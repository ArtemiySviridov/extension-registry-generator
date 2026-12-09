const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, writeFile, readFile, access, rm } = require('node:fs/promises');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { createRegistryForm } = require('../registry-form.cjs');
const { defaultMethods, defaultColumns, defaultFields } = require('../registry-form-model.cjs');
const { metadata } = require('./swagger-fixture.cjs');

async function fixture(t, settings) {
  const root = await mkdtemp(path.join(tmpdir(), 'registry-webview-'));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('registry-webview-'));
    await rm(root, { force: true, recursive: true });
  });
  for (const file of ['src/shared/routesNames.ts', 'src/shared/routes.ts', 'src/services/index.js', 'src/storage/provider-slices/providerSlices.ts']) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), '// fixture');
  }
  const uri = (fsPath) => ({ scheme: 'file', fsPath, toString: () => 'file:///' + fsPath.replaceAll('\\', '/') });
  const target = path.join(root, 'registry.json');
  if (settings) await writeFile(path.join(root, 'registry-generator.config.json'), JSON.stringify(settings));
  const state = { messages: [], calls: [], creates: [], dialogs: 0, panels: 0, revealed: 0, logs: [] };
  let listener;
  let dispose;
  const panel = {
    webview: { cspSource: 'vscode-webview:', asWebviewUri: (value) => value.toString(),
      postMessage: (message) => { state.messages.push(structuredClone(message)); return Promise.resolve(true); },
      onDidReceiveMessage: (fn) => { listener = fn; return { dispose() {} }; } },
    onDidDispose: (fn) => { dispose = fn; return { dispose() {} }; },
    reveal: () => state.revealed++, dispose: () => dispose(),
  };
  const vscode = {
    Uri: { file: uri, joinPath: (base, ...parts) => uri(path.join(base.fsPath, ...parts)) },
    ViewColumn: { One: 1 }, ProgressLocation: { Notification: 15 },
    workspace: { isTrusted: true, workspaceFolders: [{ name: 'fixture', uri: uri(root) }], textDocuments: [],
      getConfiguration: () => ({ get: () => process.execPath }) },
    window: {
      createWebviewPanel: (...args) => { state.panels++; state.panelOptions = args[3]; return panel; },
      withProgress: (_options, fn) => fn({}, {}),
      showSaveDialog: async () => { state.dialogs++; return state.saveTarget === null ? undefined : uri(state.saveTarget ?? target); },
      showErrorMessage: async (message) => state.logs.push(message),
    },
  };
  const run = async (options) => {
    state.calls.push(options);
    if (options.mode === 'swagger' && state.load) return state.load();
    return { stdout: JSON.stringify(options.mode === 'sections'
      ? [{ title: 'Нормативные', path: '/refs/normative', routeName: 'REFS_NORMATIVE' }] : metadata) };
  };
  const output = { appendLine: (text) => state.logs.push(text) };
  const context = { extensionUri: uri(path.resolve(__dirname, '..')), subscriptions: [] };
  const command = createRegistryForm(vscode, output, context, async (request) => { state.creates.push(request); return state.create ? state.create(request) : 'created'; }, run);
  await command();
  const methods = defaultMethods(metadata);
  const draft = { name: 'NewRegistry', title: 'Новый реестр', parentRouteName: 'REFS_NORMATIVE',
    route: '/refs/normative/new-registry', swaggerUrl: 'http://fixture.invalid/api', methods,
    columns: defaultColumns(metadata, methods), fields: defaultFields(metadata, methods) };
  const send = async (message) => listener(message);
  const load = () => send({ type: 'load', url: draft.swaggerUrl });
  return { root, target, panel, state, vscode, draft, command, send, load };
}

test('Форма открывается один раз; CSP ограничивает скрипты и ресурсы; init не теряется', async (t) => {
  const f = await fixture(t);
  await f.command();
  assert.equal(f.state.panels, 1);
  assert.equal(f.state.revealed, 1);
  assert.match(f.panel.webview.html, /default-src 'none'/);
  assert.match(f.panel.webview.html, /script-src 'nonce-/);
  assert.doesNotMatch(f.panel.webview.html, /unsafe-inline/);
  assert.equal(f.state.panelOptions.enableScripts, true);
  assert.equal(f.state.panelOptions.localResourceRoots.length, 1);
  await f.send({ type: 'ready' });
  assert.equal(f.state.messages.at(-1).sections[0].routeName, 'REFS_NORMATIVE');
  await f.load();
  await f.send({ type: 'ready' });
  assert.equal(f.state.messages.at(-1).metadataRevision, 1);
});

test('init передаёт Swagger из конфига проекта без автоматической загрузки', async (t) => {
  const f = await fixture(t, { version: 1, swaggerUrl: 'https://fixture.invalid/project-api' });
  await f.send({ type: 'ready' });
  assert.equal(f.state.messages.at(-1).defaults.swaggerUrl, 'https://fixture.invalid/project-api');
  assert.equal(f.state.calls.some((call) => call.mode === 'swagger'), false);
  await f.load();
  await f.send({ type: 'generate', draft: f.draft });
  assert.equal(f.state.creates[0].config.swaggerUrl, f.draft.swaggerUrl);
  assert.ok(f.state.creates[0].projectSettingsSource.includes('project-api'));
});

test('Создание передаёт настройки и проект без сохранения JSON и файлового диалога', async (t) => {
  const f = await fixture(t);
  await f.load();
  await f.send({ type: 'generate', draft: f.draft });
  assert.equal(f.state.dialogs, 0);
  assert.equal(f.state.creates.length, 1);
  assert.equal(f.state.creates[0].config.name, 'NewRegistry');
  assert.equal(f.state.creates[0].configUri, undefined);
  assert.equal(f.state.creates[0].projectRoot, f.root);
  assert.match(f.state.messages.at(-1).status, /Реестр создан/);
  await assert.rejects(access(f.target));
});

test('Проверка сообщения выполняется в расширении, даже если интерфейс обойти', async (t) => {
  const f = await fixture(t);
  await f.send({ type: 'generate', draft: f.draft });
  assert.equal(f.state.creates.length, 0);
  await f.load();
  f.draft.methods.get = 'unknown.get';
  await f.send({ type: 'generate', draft: f.draft });
  assert.ok(f.state.messages.at(-1).errors['methods.get']);
  assert.equal(f.state.creates.length, 0);
  assert.equal(f.state.dialogs, 0);
  await assert.rejects(access(f.target));
});

test('Отмена плана и ошибка оставляют форму для повторной попытки без JSON', async (t) => {
  const f = await fixture(t);
  await f.load();
  for (const outcome of ['cancelled', 'failed', 'unchanged']) {
    f.state.create = async () => outcome;
    await f.send({ type: 'generate', draft: f.draft });
    const result = f.state.messages.at(-1);
    assert.equal(result.busy, false);
    assert.match(result.status, outcome === 'cancelled' ? /отменено/ : outcome === 'failed' ? /не удалось/ : /уже создан/);
  }
  f.state.create = async () => 'created';
  await f.send({ type: 'generate', draft: f.draft });
  assert.match(f.state.messages.at(-1).status, /Реестр создан/);
  assert.equal(f.state.dialogs, 0);
  await assert.rejects(access(f.target));
});

test('Повторное нажатие не запускает вторую генерацию; закрытие формы передаётся команде', async (t) => {
  const f = await fixture(t);
  await f.load();
  let done;
  f.state.create = async (request) => {
    assert.equal(request.isCancelled(), false);
    await new Promise((resolve) => { done = resolve; });
    assert.equal(request.isCancelled(), true);
    return 'cancelled';
  };
  const pending = f.send({ type: 'generate', draft: f.draft });
  await f.send({ type: 'generate', draft: f.draft });
  assert.equal(f.state.creates.length, 1);
  f.panel.dispose();
  const count = f.state.messages.length;
  done();
  await pending;
  assert.equal(f.state.messages.length, count);
});

test('Параллельная загрузка блокируется; закрытая форма не получает результаты', async (t) => {
  const f = await fixture(t);
  let resolve;
  f.state.load = () => new Promise((done) => { resolve = done; });
  const loading = f.load();
  await f.load();
  assert.equal(f.state.calls.filter((call) => call.mode === 'swagger').length, 1);
  f.panel.dispose();
  const count = f.state.messages.length;
  resolve({ stdout: JSON.stringify(metadata) });
  await loading;
  assert.equal(f.state.messages.length, count);
  assert.equal(f.state.dialogs, 0);
});

test('Ошибка Swagger позволяет повторить загрузку, потеря доверия блокирует создание', async (t) => {
  const f = await fixture(t);
  f.state.load = async () => { throw new Error('HTTP 503'); };
  await f.load();
  assert.match(f.state.messages.at(-1).errors.general, /503/);
  assert.equal(f.state.messages.at(-1).busy, false);
  f.state.load = undefined;
  await f.load();
  f.vscode.workspace.isTrusted = false;
  await f.send({ type: 'generate', draft: f.draft });
  assert.match(f.state.messages.at(-1).errors.general, /доверенной/);
  assert.equal(f.state.dialogs, 0);
});


test('Основная команда открывает форму; JSON вынесен в отдельную команду', async () => {
  const handlers = new Map();
  const openForm = () => {};
  const fromConfig = () => {};
  const disposable = { dispose() {} };
  const vscode = {
    window: { createOutputChannel: () => disposable },
    workspace: { registerTextDocumentContentProvider: () => disposable, onDidCloseTextDocument: () => disposable },
    commands: { registerCommand: (id, handler) => { handlers.set(id, handler); return disposable; } },
  };
  const dependencies = { vscode, './command.cjs': { createRegistryCommand: () => fromConfig },
    './registry-form.cjs': { createRegistryForm: (_vscode, _output, _context, generator) => {
      assert.equal(generator, fromConfig);
      return openForm;
    } } };
  const module = { exports: {} };
  const source = await readFile(path.resolve(__dirname, '../extension.cjs'), 'utf8');
  new Function('require', 'module', source)((name) => dependencies[name], module);
  module.exports.activate({ subscriptions: [] });
  assert.equal(handlers.get('extensionRegistryGenerator.create'), openForm);
  assert.equal(handlers.get('extensionRegistryGenerator.newConfig'), openForm);
  assert.equal(handlers.get('extensionRegistryGenerator.fromConfig'), fromConfig);
  const { contributes } = require('../package.json');
  assert.ok(contributes.commands.every(({ command }) => handlers.has(command)));
  assert.deepEqual(contributes.commands.map(({ command }) => command), [
    'extensionRegistryGenerator.create', 'extensionRegistryGenerator.fromConfig',
  ]);
});
