const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, writeFile, access, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { createConfigWizard } = require('../wizard.cjs');
const { CancelledError } = require('../runner.cjs');
const { metadata } = require('./swagger-fixture.cjs');
const { installQuickInput } = require('./quick-input-mock.cjs');

async function fixture(t, settings = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'extension-config-wizard-'));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('extension-config-wizard-'));
    await rm(root, { recursive: true, force: true });
  });
  const markerPath = path.join(root, 'src/shared/routes.ts');
  for (const file of ['src/shared/routesNames.ts', 'src/shared/routes.ts', 'src/services/index.js', 'src/storage/provider-slices/providerSlices.ts']) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), '// fixture');
  }
  const target = path.join(root, 'registry.new-registry.config.json');
  const uri = (fsPath) => ({ scheme: 'file', fsPath });
  const state = { errors: [], information: [], calls: [], inputOptions: [], saveOptions: [], opened: [], log: '' };
  const answers = [...(settings.inputs ?? ['NewRegistry', 'Новый реестр', '/refs/normative/new-registry', 'http://fixture.invalid/v3/api-docs'])];
  const saves = [...(settings.savePaths ?? [target])];
  const vscode = {
    Uri: { file: uri }, ProgressLocation: { Notification: 15 },
    workspace: {
      isTrusted: true, workspaceFolders: [{ name: 'extension', uri: uri(root) }], textDocuments: [],
      getConfiguration: () => ({ get: () => process.execPath }),
      openTextDocument: async (chosen) => ({ uri: chosen }),
    },
    window: {
      showInputBox: async (options) => { state.inputOptions.push(options); return answers.shift(); },
      showQuickPick: async (items, options) => options.title === '13. Сохранение настроек' && state.saveOptions.length && !saves.length
        ? undefined : items[0]?.section
        ? settings.cancelSection ? undefined : items[0]
        : options.canPickMany ? items.filter((item) => item.picked) : items[0],
      showSaveDialog: async (options) => {
        state.saveOptions.push(options);
        const file = saves.shift();
        return file ? uri(file) : undefined;
      },
      showTextDocument: async (document) => state.opened.push(document.uri.fsPath),
      showInformationMessage: async (message) => { state.information.push(message); },
      showErrorMessage: async (message, ...actions) => {
        state.errors.push(message);
        return settings.retryExisting && actions.includes('Выбрать другое имя') ? 'Выбрать другое имя' : undefined;
      },
      withProgress: async (_options, fn) => fn({}, { isCancellationRequested: false }),
    },
  };
  installQuickInput(vscode);
  const output = { appendLine(text) { state.log += text + '\n'; }, show() {} };
  const run = async (options) => {
    state.calls.push(options);
    if (settings.failure) throw settings.failure;
    return { stdout: JSON.stringify(options.mode === 'swagger' ? metadata :
      settings.sections ?? [{ routeName: 'REFS_NORMATIVE', path: '/refs/normative', title: 'Нормативные' }]), stderr: '', files: [] };
  };
  return { root, target, markerPath, state, vscode, command: createConfigWizard(vscode, output, run) };
}

test('Мастер сохраняет заполненный конфиг и открывает его без генерации страницы', async (t) => {
  const f = await fixture(t);
  await f.command();
  const draft = JSON.parse(await readFile(f.target, 'utf8'));
  assert.deepEqual(draft, {
    name: 'NewRegistry', title: 'Новый реестр', route: '/refs/normative/new-registry',
    routeName: 'REFS_NORMATIVE_NEWREGISTRY', parentRouteName: 'REFS_NORMATIVE',
    swaggerUrl: 'http://fixture.invalid/v3/api-docs',
    methods: { get: 'sample.get', create: 'sample.post', update: 'sample.put', delete: 'sample.deleterecord' },
    columns: [{ field: 'scaption', headerName: 'Название', width: 200 }, { field: 'nactive', headerName: 'Используется', width: 200 }],
    form: { fields: [{ field: 'scaption', input: 'text', label: 'Название' },
      { field: 'nactive', input: 'checkbox', label: 'Используется', checkedValue: 1, uncheckedValue: 0 }] },
  });
  assert.equal(await readFile(f.markerPath, 'utf8'), '// fixture');
  assert.deepEqual(f.state.opened, [f.target]);
  assert.equal(f.state.calls.length, 2);
  assert.equal(f.state.calls[0].mode, 'sections');
  assert.equal(f.state.calls[1].mode, 'swagger');
  assert.equal(f.state.calls[0].write, undefined);
  assert.equal(f.state.errors.length, 0);
  assert.equal(f.state.inputOptions[2].value, '/refs/normative/new-registry');
  assert.equal(f.state.saveOptions[0].defaultUri.fsPath, f.target);
});

for (const [label, settings] of [
  ['имя', { inputs: [] }],
  ['название', { inputs: ['NewRegistry'] }],
  ['раздел', { cancelSection: true }],
  ['адрес', { inputs: ['NewRegistry', 'Реестр'] }],
  ['Swagger', { inputs: ['NewRegistry', 'Реестр', '/refs/new-registry'] }],
  ['сохранение', { savePaths: [] }],
]) {
  test(`Отмена на шаге «${label}» ничего не записывает`, async (t) => {
    const f = await fixture(t, settings);
    await f.command();
    await assert.rejects(access(f.target));
    assert.equal(f.state.errors.length, 0);
    assert.deepEqual(f.state.opened, []);
  });
}

test('Неверные значения не доходят до сохранения', async (t) => {
  for (const inputs of [
    ['wrong-name'], ['NewRegistry', '   '], ['NewRegistry', 'Реестр', '/refs/test?query=1'],
  ]) {
    const f = await fixture(t, { inputs });
    await f.command();
    assert.equal(f.state.errors.length, 0);
    assert.ok(f.vscode.quickInputs.some((input) => input.validationMessage));
    assert.equal(f.state.saveOptions.length, 0);
    await assert.rejects(access(f.target));
  }
});

test('Имя с аббревиатурой преобразуется в адрес, строки JSON экранируются', async (t) => {
  const f = await fixture(t, { inputs: ['HTTPServers', ' Серверы "HTTP"\nтест ', '/refs/normative/http-servers', 'http://fixture.invalid/api'] });
  await f.command();
  const draft = JSON.parse(await readFile(f.target, 'utf8'));
  assert.equal(draft.title, 'Серверы "HTTP"\nтест');
  assert.equal(f.state.inputOptions[2].value, '/refs/normative/http-servers');
  assert.equal(draft.routeName, 'REFS_NORMATIVE_HTTPSERVERS');
});

test('Существующий файл не перезаписывается, можно выбрать другое имя', async (t) => {
  const f = await fixture(t, { retryExisting: true });
  await writeFile(f.target, '// existing');
  const second = path.join(f.root, 'second.json');
  let count = 0;
  f.vscode.window.showSaveDialog = async () => ({ scheme: 'file', fsPath: count++ === 0 ? f.target : second });
  await f.command();
  assert.equal(await readFile(f.target, 'utf8'), '// existing');
  assert.equal(JSON.parse(await readFile(second, 'utf8')).name, 'NewRegistry');
  assert.match(f.state.errors[0], /не будет перезаписан/);
});

test('Несохранённый документ с тем же путём блокирует запись', async (t) => {
  const f = await fixture(t);
  f.vscode.workspace.textDocuments.push({ isDirty: true, uri: { scheme: 'file', fsPath: f.target } });
  await f.command();
  await assert.rejects(access(f.target));
  assert.match(f.state.errors[0], /несохранённый документ/);
});

test('Нет разделов или CLI вернул некорректные данные — мастер останавливается', async (t) => {
  for (const sections of [[], [{}], [{ routeName: 'BAD', title: 'Test', path: '/refs?bad' }]]) {
    const f = await fixture(t, { sections });
    await f.command();
    assert.equal(f.state.inputOptions.length, 0);
    assert.equal(f.state.errors.length, 1);
  }
});

test('Отмена чтения разделов не показывается как ошибка', async (t) => {
  const f = await fixture(t, { failure: new CancelledError() });
  await f.command();
  assert.equal(f.state.errors.length, 0);
  assert.equal(f.state.inputOptions.length, 0);
});

test('Недоверенный проект не запускает CLI', async (t) => {
  const f = await fixture(t);
  f.vscode.workspace.isTrusted = false;
  await f.command();
  assert.equal(f.state.calls.length, 0);
  assert.match(f.state.errors[0], /доверенной/);
});

for (let targetStep = 2; targetStep <= 13; targetStep += 1) {
  test(`Назад с шага ${targetStep}: ответы восстанавливаются, переходы через API не закрывают мастер`, async (t) => {
    const f = await fixture(t);
    let returned = false;
    const defaults = { 1: 'NewRegistry', 2: 'Новый реестр', 5: 'http://fixture.invalid/v3/api-docs' };
    const maybeBack = (options) => {
      if (options.step === targetStep && !returned) {
        returned = true;
        return true;
      }
      return false;
    };
    f.vscode.window.showInputBox = async (options) => maybeBack(options)
      ? { navigate: 'back', value: options.value || defaults[options.step] }
      : options.value || defaults[options.step];
    f.vscode.window.showQuickPick = async (items, options) => {
      await assert.rejects(access(f.target));
      if (maybeBack(options)) return { navigate: 'back' };
      return options.canPickMany ? items.filter((item) => item.picked) : options.activeItems[0] ?? items[0];
    };
    await f.command();
    assert.equal(returned, true);
    assert.deepEqual(f.state.errors, []);
    assert.equal(JSON.parse(await readFile(f.target, 'utf8')).name, 'NewRegistry');
    const controls = f.vscode.quickInputs;
    const position = controls.findIndex((control) => control.step === targetStep);
    assert.equal(controls[position + 1].step, targetStep - 1);
    assert.equal(f.state.calls.filter((call) => call.mode === 'swagger').length, 1);
  });
}

test('Незавершённое название восстанавливается после Назад; имя и автоматический адрес обновляются', async (t) => {
  const f = await fixture(t);
  let nameVisits = 0;
  let titleVisits = 0;
  f.vscode.window.showInputBox = async (options) => {
    if (options.step === 1) return ++nameVisits === 1 ? 'NewRegistry' : 'RenamedRegistry';
    if (options.step === 2) {
      if (++titleVisits === 1) return { navigate: 'back', value: 'Мой черновик' };
      assert.equal(options.value, 'Мой черновик');
    }
    return options.value || 'http://fixture.invalid/v3/api-docs';
  };
  await f.command();
  const draft = JSON.parse(await readFile(f.target, 'utf8'));
  assert.equal(draft.title, 'Мой черновик');
  assert.equal(draft.route, '/refs/normative/renamed-registry');
  assert.equal(draft.routeName, 'REFS_NORMATIVE_RENAMEDREGISTRY');
  assert.match(f.state.saveOptions[0].defaultUri.fsPath, /registry\.renamed-registry\.config\.json$/);
});

test('Отмена системного сохранения возвращает к мастеру, после Назад можно изменить настройки', async (t) => {
  const f = await fixture(t);
  let saves = 0;
  let returned = false;
  const choose = f.vscode.window.showQuickPick;
  f.vscode.window.showSaveDialog = async () => ++saves === 1 ? undefined : { scheme: 'file', fsPath: f.target };
  f.vscode.window.showQuickPick = async (items, options) => {
    if (options.step === 13 && saves === 1 && !returned) {
      returned = true;
      return { navigate: 'back' };
    }
    return choose(items, options);
  };
  await f.command();
  assert.equal(returned, true);
  assert.equal(saves, 2);
  assert.equal(JSON.parse(await readFile(f.target, 'utf8')).name, 'NewRegistry');
});
