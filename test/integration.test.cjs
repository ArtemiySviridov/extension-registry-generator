const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, writeFile, rm, access } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createConfigWizard } = require('../wizard.cjs');
const { createRegistryCommand } = require('../command.cjs');
const { swaggerFixture } = require('./swagger-fixture.cjs');

test('Мастер → заполненный конфиг → настоящий CLI → создание и повторный запуск', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'extension-wizard-integration-'));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('extension-wizard-integration-'));
    await rm(root, { recursive: true, force: true });
  });
  const originals = new Map([
    ['src/shared/routesNames.ts', "const NAMES={REFS_NORMATIVE:'/refs/normative'} as const;export default NAMES;\n"],
    ['src/shared/routes.ts', "import NAMES from './routesNames';import RefsPage from '@/views/RefsPage';export const routes=[{path:NAMES.REFS_NORMATIVE,exact:true,name:'Нормативные',component:RefsPage,props:{items:[]}}] as const;\n"],
    ['src/services/index.js', 'export {};\n'],
    ['src/storage/provider-slices/providerSlices.ts', "import {} from '@/services';const PROVIDER_SLICE_NAMES={} as const;const enum TYPE_SLICE{GET,OTHER}const createSlice=(type:TYPE_SLICE,name:string,service:unknown)=>null;const providerSliceThunks={} as const;export {PROVIDER_SLICE_NAMES,providerSliceThunks};\n"],
  ]);
  for (const [file, content] of originals) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), content);
  }
  const support = await mkdtemp(path.join(tmpdir(), 'extension-wizard-support-'));
  const previousOptions = process.env.NODE_OPTIONS;
  t.after(async () => {
    if (previousOptions === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = previousOptions;
    assert.equal(path.dirname(path.resolve(support)), path.resolve(tmpdir()));
    assert.ok(path.basename(support).startsWith('extension-wizard-support-'));
    await rm(support, { recursive: true, force: true });
  });
  const preload = path.join(support, 'swagger-fixture.mjs');
  await writeFile(preload, `globalThis.fetch=async()=>new Response(${JSON.stringify(JSON.stringify(swaggerFixture()))});\n`);
  process.env.NODE_OPTIONS = (previousOptions ? previousOptions + ' ' : '') + '--import=' + pathToFileURL(preload).href;
  await assert.rejects(access(path.join(root, 'tools')));
  await assert.rejects(access(path.join(root, 'node_modules')));
  const target = path.join(root, 'registry.integration.config.json');
  const uri = (fsPath) => ({ scheme: 'file', fsPath });
  const inputs = ['IntegrationRegistry', 'Проверка интеграции', '/refs/normative/integration-registry', 'http://fixture.invalid/api'];
  const errors = [], opened = [], previews = [], messages = [];
  const vscode = {
    Uri: { file: uri }, ProgressLocation: { Notification: 15 },
    workspace: {
      isTrusted: true, workspaceFolders: [{ name: 'fixture', uri: uri(root) }], textDocuments: [],
      getConfiguration: () => ({ get: () => process.execPath }),
      openTextDocument: async (chosen) => ({ uri: chosen, isDirty: false }),
    },
    window: {
      withProgress: async (_options, fn) => fn({}, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) }),
      showInputBox: async () => inputs.shift(),
      showQuickPick: async (items, options) => options.canPickMany ? items.filter((item) => item.picked) : items[0],
      showSaveDialog: async () => uri(target),
      showOpenDialog: async () => [uri(target)],
      showTextDocument: async (document) => opened.push(document.uri.fsPath),
      showInformationMessage: async (message, ...actions) => { messages.push(message); return actions.includes('Создать') ? 'Создать' : undefined; },
      showErrorMessage: async (message) => errors.push(message),
    },
  };
  const output = { clear() {}, append() {}, appendLine() {}, show() {} };
  await createConfigWizard(vscode, output)();
  assert.deepEqual(errors, []);
  const config = JSON.parse(await readFile(target, 'utf8'));
  assert.equal(config.methods.get, 'sample.get');
  assert.equal(config.form.fields[1].input, 'checkbox');
  for (const [file, content] of originals) assert.equal(await readFile(path.join(root, file), 'utf8'), content);
  const page = path.join(root, 'src/views/IntegrationRegistry/IntegrationRegistry.jsx');
  await assert.rejects(access(page));
  const command = createRegistryCommand(vscode, output, { async show(text) { previews.push(text); } });
  await command();
  assert.deepEqual(errors, []);
  assert.ok(opened.includes(page));
  assert.ok((await readFile(page, 'utf8')).includes('getIntegrationRegistry'));
  assert.ok((await readFile(path.join(root, 'src/shared/routes.ts'), 'utf8')).includes('component: IntegrationRegistry'));
  assert.ok(previews[0].includes('new:'));
  const snapshots = new Map();
  for (const file of originals.keys()) snapshots.set(file, await readFile(path.join(root, file), 'utf8'));
  await command();
  assert.deepEqual(errors, []);
  assert.ok(messages.some((message) => message.includes('уже создан')));
  for (const [file, content] of snapshots) assert.equal(await readFile(path.join(root, file), 'utf8'), content);
  await assert.rejects(access(path.join(root, 'tools')));
  await assert.rejects(access(path.join(root, 'node_modules')));
});
