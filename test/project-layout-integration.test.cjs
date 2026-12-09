const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, writeFile, readFile, access, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const ts = require('typescript');
const { swaggerFixture, metadata } = require('./swagger-fixture.cjs');
const { resolveLayout, moduleSpecifier } = require('../project-layout.cjs');
const { readProjectSettings, CONFIG_NAME } = require('../project-settings.cjs');
const { selectProject, GENERATOR_PATH } = require('../workspace.cjs');
const { createRegistryCommand } = require('../command.cjs');
const { runCli } = require('../runner.cjs');
const { defaultMethods, defaultColumns, defaultFields, buildConfig } = require('../registry-form-model.cjs');

async function fixture(t, paths) {
  const root = await mkdtemp(path.join(tmpdir(), 'registry-custom-layout-'));
  const previousOptions = process.env.NODE_OPTIONS;
  t.after(async () => {
    if (previousOptions === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = previousOptions;
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('registry-custom-layout-'));
    await rm(root, { force: true, recursive: true });
  });
  const layout = resolveLayout(paths);
  const files = new Map([
    [CONFIG_NAME, JSON.stringify({ version: 1, swaggerUrl: 'http://fixture.invalid/project-api', paths })],
    [`${layout.shared}/routesNames.ts`, "const NAMES={REFS_NORMATIVE:'/refs/normative'} as const;export default NAMES;\n"],
    [`${layout.shared}/routes.ts`, `import NAMES from './routesNames';import RefsPage from '${moduleSpecifier(layout, layout.shared, layout.views + '/RefsPage')}';export const routes=[{path:NAMES.REFS_NORMATIVE,exact:true,name:'Нормативные',component:RefsPage,props:{items:[]}}] as const;\n`],
    [`${layout.services}/index.js`, 'export {};\n'],
    [`${layout.storage}/provider-slices/providerSlices.ts`, `import {} from '${moduleSpecifier(layout, layout.storage + '/provider-slices', layout.services)}';const PROVIDER_SLICE_NAMES={} as const;const enum TYPE_SLICE{GET,OTHER}const createSlice=(type:TYPE_SLICE,name:string,service:unknown)=>null;const providerSliceThunks={} as const;export {PROVIDER_SLICE_NAMES,providerSliceThunks};\n`],
    [`${layout.storage}/provider-slices/index.js`, "export * from './providerSlices';\n"],
    [`${layout.storage}/index.js`, "export * from './provider-slices';\n"],
    [`${layout.components}/index.js`, 'export {};\n'],
    [`${layout.models}/index.js`, 'export {};\n'],
    [`${layout.shared}/index.js`, 'export {};\n'],
    [`${layout.shared}/utils/index.js`, 'export {};\n'],
    [`${layout.views}/RefsPage/index.jsx`, 'export default () => null;\n'],
  ]);
  for (const [file, content] of files) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), content);
  }
  const preload = path.join(root, 'fixture-fetch.mjs');
  await writeFile(preload, `globalThis.fetch=async (url)=>{if(url!=='http://fixture.invalid/project-api'&&url!=='http://fixture.invalid/form-api')throw new Error('Unexpected URL: '+url);return new Response(${JSON.stringify(JSON.stringify(swaggerFixture()))});};\n`);
  process.env.NODE_OPTIONS = (previousOptions ? previousOptions + ' ' : '') + '--import=' + pathToFileURL(preload).href;
  const uri = (fsPath) => ({ scheme: 'file', fsPath });
  const errors = [], opened = [], previews = [];
  const vscode = {
    Uri: { file: uri }, ProgressLocation: { Notification: 15 },
    workspace: { isTrusted: true, workspaceFolders: [{ name: 'custom-layout', uri: uri(root) }], textDocuments: [],
      getConfiguration: () => ({ get: () => process.execPath }), openTextDocument: async (target) => ({ uri: target }) },
    window: {
      withProgress: (_settings, callback) => callback({}, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) }),
      showInformationMessage: async (_message, ...actions) => actions.includes('Создать') ? 'Создать' : undefined,
      showErrorMessage: async (message) => errors.push(message),
      showTextDocument: async (document) => opened.push(document.uri.fsPath),
    },
  };
  const output = { clear() {}, append() {}, appendLine() {}, show() {} };
  const command = createRegistryCommand(vscode, output, { show: async (text) => previews.push(text) });
  const methods = defaultMethods(metadata);
  const { config, errors: validation } = buildConfig({ name: 'LayoutRegistry', title: 'Проверка путей',
    route: '/refs/normative/layout-registry', parentRouteName: 'REFS_NORMATIVE', swaggerUrl: 'http://fixture.invalid/form-api',
    methods, columns: defaultColumns(metadata, methods), fields: defaultFields(metadata, methods),
  }, [{ routeName: 'REFS_NORMATIVE' }], metadata, 'http://fixture.invalid/form-api');
  assert.deepEqual(Object.keys(validation), []);
  return { root, layout, vscode, command, config, errors, opened, previews };
}

async function assertImportsResolve(root, layout, relative) {
  const filename = path.join(root, relative);
  const content = await readFile(filename, 'utf8');
  const source = ts.createSourceFile(filename, content, ts.ScriptTarget.Latest, true);
  assert.equal(source.parseDiagnostics.length, 0, 'Generated syntax: ' + relative);
  for (const statement of source.statements) {
    if ((!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) || !statement.moduleSpecifier) continue;
    const specifier = statement.moduleSpecifier.text;
    if (!specifier.startsWith('@/') && !specifier.startsWith('.')) continue;
    const target = specifier.startsWith('@/') ? path.join(root, layout.sourceRoot, specifier.slice(2))
      : path.resolve(path.dirname(filename), specifier);
    const candidates = [target, ...['.js', '.jsx', '.ts', '.tsx', '/index.js', '/index.jsx'].map((suffix) => target + suffix)];
    let resolved = false;
    for (const candidate of candidates) {
      try { await readFile(candidate); resolved = true; break; }
      catch (error) { if (!['ENOENT', 'EISDIR', 'EPERM'].includes(error.code)) throw error; }
    }
    assert.ok(resolved, `${relative}: unresolved ${specifier}`);
  }
  return content;
}

for (const [label, paths] of [
  ['перенос src в app', { sourceRoot: 'app' }],
  ['переименование всех папок', { sourceRoot: 'app', views: 'app/screens', services: 'app/api', models: 'app/entities', shared: 'app/common', storage: 'app/state', components: 'app/ui' }],
  ['папки вне sourceRoot и пробелы в пути', { sourceRoot: 'app', views: 'screens', services: 'api client', models: 'entities', shared: 'common', storage: 'state', components: 'ui' }],
  ['переопределение только services', { services: 'src/api' }],
]) {
  test(`Реальный CLI и команда расширения: ${label}`, async (t) => {
    const f = await fixture(t, paths);
    const project = await selectProject(f.vscode);
    assert.equal(project.settings.paths.services, f.layout.services);
    const sections = await runCli({ nodePath: process.execPath, cliPath: GENERATOR_PATH, projectRoot: f.root, mode: 'sections' });
    assert.equal(JSON.parse(sections.stdout)[0].routeName, 'REFS_NORMATIVE');
    const settings = await readProjectSettings(f.root);
    assert.equal(await f.command({ config: f.config, projectRoot: f.root, projectSettingsSource: settings.source }), 'created');
    assert.deepEqual(f.errors, []);
    assert.deepEqual(f.opened, [path.join(f.root, f.layout.views, 'LayoutRegistry/LayoutRegistry.jsx')]);
    assert.ok(f.previews[0].includes('new:'));
    for (const file of [
      `${f.layout.views}/LayoutRegistry/LayoutRegistry.jsx`, `${f.layout.views}/LayoutRegistry/LayoutRegistryForm.jsx`,
      `${f.layout.views}/LayoutRegistry/LayoutRegistryModal.jsx`, `${f.layout.views}/LayoutRegistry/index.js`,
      `${f.layout.services}/LayoutRegistry.service.js`, `${f.layout.services}/index.js`,
      `${f.layout.models}/LayoutRegistry.model.jsx`, `${f.layout.storage}/provider-slices/providerSlices.ts`, `${f.layout.shared}/routes.ts`,
    ]) await assertImportsResolve(f.root, f.layout, file);
    assert.equal(await f.command({ config: f.config, projectRoot: f.root }), 'unchanged');
    assert.deepEqual(f.errors, []);
    if (f.layout.views !== 'src/views') await assert.rejects(access(path.join(f.root, 'src/views/LayoutRegistry')));
    await assert.rejects(access(path.join(f.root, 'node_modules')));
  });
}

test('Отдельный CLI берёт Swagger из конфига проекта, если его нет в настройках реестра', async (t) => {
  const f = await fixture(t, { sourceRoot: 'app' });
  delete f.config.swaggerUrl;
  const options = { nodePath: process.execPath, cliPath: GENERATOR_PATH, projectRoot: f.root, configText: JSON.stringify(f.config) };
  const plan = await runCli(options);
  assert.ok(plan.files.length > 0);
  await runCli({ ...options, write: true });
  assert.ok((await readFile(path.join(f.root, 'app/shared/routes.ts'), 'utf8')).includes('LayoutRegistry'));
});

test('Подстановка Swagger не скрывает проверку типа конфига реестра', async (t) => {
  const f = await fixture(t, {});
  for (const configText of ['null', '[]', '"invalid"']) {
    await assert.rejects(runCli({ nodePath: process.execPath, cliPath: GENERATOR_PATH, projectRoot: f.root, configText }), /JSON-объект/);
  }
});
