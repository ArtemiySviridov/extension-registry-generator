const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, writeFile, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { createRegistryCommand } = require('../command.cjs');
const { CancelledError } = require('../runner.cjs');

async function fixture(t, options = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'extension-extension-command-'));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('extension-extension-command-'));
    await rm(root, { recursive: true, force: true });
  });
  for (const file of ['src/shared/routesNames.ts', 'src/shared/routes.ts', 'src/services/index.js', 'src/storage/provider-slices/providerSlices.ts']) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), '// fixture');
  }
  const configPath = path.join(root, 'registry.json');
  await writeFile(configPath, JSON.stringify({ name: 'Sample', title: 'Пример' }));
  const target = path.join(root, 'src/views/Sample/Sample.jsx');
  const uri = (fsPath) => ({ scheme: 'file', fsPath });
  const document = { uri: uri(configPath), isDirty: false, async save() { this.isDirty = false; return true; } };
  const state = { errors: [], messages: [], previews: [], calls: [], opened: [], logs: '', progress: [] };
  const vscode = {
    Uri: { file: uri },
    ProgressLocation: { Notification: 15 },
    workspace: {
      isTrusted: true,
      workspaceFolders: [{ name: 'project', uri: uri(root) }],
      textDocuments: [document],
      getConfiguration: () => ({ get: () => process.execPath }),
      openTextDocument: async (chosen) => chosen.fsPath === configPath ? document : { uri: chosen },
    },
    window: {
      showOpenDialog: async () => [uri(configPath)],
      showQuickPick: async (items) => items[0],
      showWarningMessage: async () => 'Сохранить',
      showInformationMessage: async (message, ...actions) => {
        state.messages.push(message);
        if (actions.includes('Создать')) {
          await options.beforeConfirm?.({ root, configPath, document, target, vscode });
          return options.answer ?? 'Создать';
        }
      },
      showErrorMessage: async (message) => state.errors.push(message),
      showTextDocument: async (doc) => state.opened.push(doc.uri.fsPath),
      withProgress: async (settings, fn) => {
        state.progress.push(settings);
        return fn({}, { isCancellationRequested: false });
      },
    },
  };
  const output = { clear() { state.logs = ''; }, append(text) { state.logs += text; },
    appendLine(text) { state.logs += text + '\n'; }, show() {} };
  const preview = { async show(text) { state.previews.push(text); } };
  const runCli = async (args) => {
    state.calls.push(args);
    if (options.runCli) return options.runCli(args, { target, state });
    if (args.write) {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, '// created');
    }
    const files = [{ path: target, status: options.status ?? 'new' }];
    return { stdout: files[0].status + ': ' + target, stderr: '', files };
  };
  return { root, configPath, target, document, state, vscode, command: createRegistryCommand(vscode, output, preview, runCli) };
}

test('Создание выполняется после просмотра и подтверждения, страница открывается', async (t) => {
  const f = await fixture(t);
  await f.command();
  assert.equal(f.state.errors.length, 0);
  assert.equal(f.state.previews.length, 1);
  assert.deepEqual(f.state.calls.map((call) => Boolean(call.write)), [false, true]);
  assert.equal(f.state.calls[0].projectRoot, f.root);
  assert.equal(f.state.calls[1].configPath, f.configPath);
  assert.equal(f.state.progress[0].cancellable, true);
  assert.equal(f.state.progress[1].cancellable, false);
  assert.equal(await readFile(f.target, 'utf8'), '// created');
  assert.deepEqual(f.state.opened, [f.target]);
});

test('Запуск из формы использует готовый конфиг без повторного выбора файла', async (t) => {
  const f = await fixture(t);
  f.vscode.window.showOpenDialog = async () => { throw new Error('Не должен открываться'); };
  await f.command({ configUri: f.document.uri, projectRoot: f.root });
  assert.equal(f.state.errors.length, 0);
  assert.deepEqual(f.state.calls.map((call) => Boolean(call.write)), [false, true]);
  assert.equal(f.state.calls[0].configPath, f.configPath);
});

test('Закрытый проект формы блокирует генерацию вместо выбора другой папки', async (t) => {
  const f = await fixture(t);
  await f.command({ configUri: f.document.uri, projectRoot: path.join(f.root, 'closed') });
  assert.equal(f.state.calls.length, 0);
  assert.match(f.state.errors[0], /больше не открыт/);
});

test('Смена конфига проекта после плана не запускает запись', async (t) => {
  const f = await fixture(t, { beforeConfirm: async ({ root }) => {
    await writeFile(path.join(root, 'registry-generator.config.json'), JSON.stringify({ paths: { views: 'src/screens' } }));
  } });
  assert.equal(await f.command(), 'failed');
  assert.deepEqual(f.state.calls.map((call) => Boolean(call.write)), [false]);
  assert.match(f.state.errors[0], /Настройки проекта изменились/);
});

test('Изменение настроек после открытия формы обнаруживается до подготовки плана', async (t) => {
  const f = await fixture(t);
  assert.equal(await f.command({ config: { name: 'Sample' }, projectRoot: f.root, projectSettingsSource: '{}' }), 'failed');
  assert.equal(f.state.calls.length, 0);
  assert.match(f.state.errors[0], /после открытия формы/);
});

for (const status of ['conflict', 'same']) {
  test(`План ${status} не запускает запись`, async (t) => {
    const f = await fixture(t, { status });
    await f.command();
    assert.equal(f.state.calls.length, 1);
    assert.equal(f.state.errors.length, status === 'conflict' ? 1 : 0);
    assert.equal(f.state.messages.some((message) => message.includes('Изменяемых файлов')), false);
  });
}

test('Отмена выбора и отказ от создания не записывают файлы', async (t) => {
  const f = await fixture(t, { answer: 'Отмена' });
  await f.command();
  assert.equal(f.state.calls.length, 1);
  f.vscode.window.showOpenDialog = async () => undefined;
  await f.command();
  assert.equal(f.state.calls.length, 1);
});

test('Несохранённый конфиг сохраняется только после выбора пользователя', async (t) => {
  const f = await fixture(t, { answer: 'Отмена' });
  f.document.isDirty = true;
  f.vscode.window.showWarningMessage = async () => undefined;
  await f.command();
  assert.equal(f.state.calls.length, 0);
  assert.equal(f.document.isDirty, true);
  f.vscode.window.showWarningMessage = async () => 'Сохранить';
  await f.command();
  assert.equal(f.document.isDirty, false);
  assert.equal(f.state.calls.length, 1);
});

test('При нескольких проектах используется выбранный корень', async (t) => {
  const f = await fixture(t, { answer: 'Отмена', runCli: async (args) => ({
    stdout: '', stderr: '', files: [{ status: 'new', path: path.join(args.projectRoot, 'src/views/Sample/Sample.jsx') }],
  }) });
  const second = path.join(f.root, 'second-project');
  for (const file of ['src/shared/routesNames.ts', 'src/shared/routes.ts', 'src/services/index.js', 'src/storage/provider-slices/providerSlices.ts']) {
    await mkdir(path.dirname(path.join(second, file)), { recursive: true });
    await writeFile(path.join(second, file), '// second project');
  }
  f.vscode.workspace.workspaceFolders.push({ name: 'second', uri: { scheme: 'file', fsPath: second } });
  f.vscode.window.showQuickPick = async (items) => items[1];
  await f.command();
  assert.equal(f.state.calls[0].projectRoot, second);
  assert.equal(f.state.calls[0].cliPath, path.resolve(__dirname, '../dist/generator.cjs'));
  assert.equal(f.state.errors.length, 0);
});

test('Пути вне выбранного проекта не предлагаются к записи', async (t) => {
  const f = await fixture(t, { runCli: async (_args, { target }) => ({
    stdout: '', stderr: '', files: [{ status: 'new', path: path.resolve(target, '../../../../../outside.jsx') }],
  }) });
  await f.command();
  assert.equal(f.state.calls.length, 1);
  assert.match(f.state.errors[0], /за пределами/);
});

test('Изменённый после просмотра конфиг блокирует запись', async (t) => {
  const f = await fixture(t, { beforeConfirm: async ({ configPath }) => writeFile(configPath, '{}') });
  await f.command();
  assert.equal(f.state.calls.length, 1);
  assert.match(f.state.errors[0], /Конфиг изменился/);
});

test('Изменённый файл плана и несохранённый редактор блокируют запись', async (t) => {
  const f = await fixture(t, { beforeConfirm: async ({ target }) => {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, '// manual edit');
  } });
  await f.command();
  assert.equal(f.state.calls.length, 1);
  assert.match(f.state.errors[0], /Файл изменился/);
  assert.equal(await readFile(f.target, 'utf8'), '// manual edit');
  const dirty = await fixture(t, { beforeConfirm: async ({ target, vscode }) => {
    vscode.workspace.textDocuments.push({ isDirty: true, uri: { scheme: 'file', fsPath: target } });
  } });
  await dirty.command();
  assert.equal(dirty.state.calls.length, 1);
  assert.match(dirty.state.errors[0], /Сохраните изменения/);
});

test('Недоверенная папка и отсутствие совместимого проекта не запускают процесс', async (t) => {
  const f = await fixture(t);
  f.vscode.workspace.isTrusted = false;
  await f.command();
  assert.equal(f.state.calls.length, 0);
  assert.match(f.state.errors[0], /доверенной/);
  f.vscode.workspace.isTrusted = true;
  f.vscode.workspace.workspaceFolders = [];
  await f.command();
  assert.equal(f.state.calls.length, 0);
  assert.match(f.state.errors[1], /Откройте корень/);
});

test('Ошибка и отмена процесса обрабатываются без записи', async (t) => {
  const f = await fixture(t, { runCli: async () => { throw new Error('Ошибка API'); } });
  await f.command();
  assert.match(f.state.errors[0], /Ошибка API/);
  const cancelled = await fixture(t, { runCli: async () => { throw new CancelledError(); } });
  await cancelled.command();
  assert.equal(cancelled.state.errors.length, 0);
  assert.match(cancelled.state.logs, /отменён/);
});

test('Повторный параллельный запуск не создаёт второй процесс', async (t) => {
  let release;
  let ready;
  const waiting = new Promise((resolve) => { ready = resolve; });
  const f = await fixture(t, { runCli: async () => {
    ready();
    return new Promise((resolve) => { release = () => resolve({ stdout: '', stderr: '', files: [] }); });
  } });
  const first = f.command();
  await waiting;
  await f.command();
  assert.equal(f.state.calls.length, 1);
  release();
  await first;
  assert.ok(f.state.messages.some((message) => message.includes('уже выполняется')));
});


test('Настройки из памяти создают реестр без выбора и чтения JSON; план и запись используют снимок', async (t) => {
  const config = { name: 'Sample', title: 'Исходное название' };
  const f = await fixture(t, { beforeConfirm: async () => { config.title = 'Новое название'; } });
  f.vscode.window.showOpenDialog = async () => { throw new Error('Не должен открываться'); };
  await rm(f.configPath);
  assert.equal(await f.command({ config, projectRoot: f.root }), 'created');
  assert.equal(f.state.errors.length, 0);
  assert.deepEqual(f.state.calls.map((call) => Boolean(call.write)), [false, true]);
  assert.equal(f.state.calls[0].configText, f.state.calls[1].configText);
  assert.equal(JSON.parse(f.state.calls[1].configText).title, 'Исходное название');
  assert.equal(f.state.calls[0].configPath, undefined);
  assert.equal(await readFile(f.target, 'utf8'), '// created');
});

test('Отмена, конфликт и закрытие формы до подтверждения не записывают файлы', async (t) => {
  const config = { name: 'Sample', title: 'Реестр' };
  for (const options of [{ answer: 'Отмена' }, { status: 'conflict' }, { status: 'same' }]) {
    const f = await fixture(t, options);
    const outcome = await f.command({ config, projectRoot: f.root });
    assert.equal(outcome, options.status === 'conflict' ? 'failed' : options.status === 'same' ? 'unchanged' : 'cancelled');
    assert.equal(f.state.calls.length, 1);
  }
  let closed = false;
  const f = await fixture(t, { beforeConfirm: async () => { closed = true; } });
  assert.equal(await f.command({ config, projectRoot: f.root, isCancelled: () => closed }), 'cancelled');
  assert.equal(f.state.calls.length, 1);
});
