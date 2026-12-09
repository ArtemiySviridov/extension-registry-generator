const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, writeFile, rm, access } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createConfigWizard } = require('../wizard.cjs');
const { createRegistryCommand } = require('../command.cjs');
const { swaggerFixture } = require('./swagger-fixture.cjs');
const { userSwaggerFixture, dataCarrierSwaggerFixture, disjointSwaggerFixture, preservationSwaggerFixture } = require('./api-regression-fixtures.cjs');
const { installQuickInput } = require('./quick-input-mock.cjs');
const ts = require('typescript');

function generatedModule(content, fileName, dependencies) {
  const { outputText } = ts.transpileModule(content, {
    fileName,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  new Function('require', 'exports', 'FileReader', outputText)((name) => {
    assert.ok(Object.hasOwn(dependencies, name), 'Unexpected generated import: ' + name);
    return dependencies[name];
  }, exports, dependencies.FileReader);
  return exports;
}

function elements(node) {
  if (!node || typeof node !== 'object') return [];
  return [node, ...[node.props?.children].flat(Infinity).flatMap(elements)];
}

async function checkGeneratedRuntime(config, page, service, modal, formContent, testCases) {
  const rpcCalls = [];
  const services = generatedModule(service, 'IntegrationRegistry.service.js', {
    '../shared': {
      rpc: { request: async (method, query) => { rpcCalls.push({ method, query }); return { naccepted: 1 }; } },
      Filter: { eq: (field, value) => ({ field, value }) },
    },
  });
  const prefixes = { get: 'get', create: 'post', update: 'patch', delete: 'delete' };
  assert.deepEqual(Object.keys(services).sort(), Object.keys(config.methods).map((key) => prefixes[key] + config.name).sort());
  await services.getIntegrationRegistry({ params: { page: 1 } });
  assert.deepEqual(rpcCalls.pop(), { method: config.methods.get, query: { params: { page: 1 }, sourceName: config.title } });
  if (config.methods.delete) {
    await services.deleteIntegrationRegistry({ id: 42 });
    assert.deepEqual(rpcCalls.pop(), { method: config.methods.delete, query: { params: { field: 'id', value: 42 } } });
  }
  const dispatched = [];
  let stateIndex = 0;
  let hookState = [];
  let stateWrites = [];
  const storage = {
    PROVIDER_SLICE_NAMES: Object.fromEntries(Object.keys(config.methods).map((key) => [prefixes[key].toUpperCase() + '_INTEGRATIONREGISTRY', key])),
    providerSliceThunks: Object.fromEntries(Object.keys(config.methods).map((key) => [prefixes[key] + config.name,
      ({ query }) => ({ operation: key, query })])),
  };
  const jsx = (type, props) => { assert.ok(type, 'Generated JSX references a missing component'); return { type, props }; };
  const dependencies = {
    'react': {
      useState: (initial) => {
        const index = stateIndex++;
        if (!(index in hookState)) hookState[index] = typeof initial === 'function' ? initial() : initial;
        return [hookState[index], (next) => {
          hookState[index] = typeof next === 'function' ? next(hookState[index]) : next;
          stateWrites.push({ index, value: hookState[index] });
        }];
      },
      useCallback: (callback) => callback, useRef: (initial) => ({ current: initial }),
    },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    FileReader: class {
      readAsDataURL(file) {
        queueMicrotask(() => {
          if (file.fail) return this.onerror();
          this.result = 'data:text/csv;base64,' + file.base64;
          this.onload();
        });
      }
    },
    'react-redux': { useDispatch: () => (action) => {
      dispatched.push(action);
      return { unwrap: () => services[prefixes[action.operation] + config.name](action.query) };
    } },
    '@/components': {
      ...Object.fromEntries(['Button', 'ButtonToolbar', 'Card', 'Container', 'RefreshButton', 'TableElement', 'YesNoModal',
        'Modal', 'ModalHeader', 'ModalBody', 'ModalFooter', 'Col', 'CustomInput', 'FormFeedback', 'FormGroup', 'Input', 'Label'].map((name) => [name, name])),
      Toast: { success() {}, error(message) { assert.fail(message); } },
    },
    '@/models': { MIN_HEIGHT_MAIN_CARD: 200, pageSizeList: [{ value: 20 }] },
    '@/models/IntegrationRegistry.model': { IntegrationRegistryColumnDefs: () => [] },
    '@/shared': {
      useDataParams: () => [{ page: 1, size: 20 }, () => {}], useDeepCompareEffect() {},
      useLazyRef: (factory) => ({ current: factory() }),
      useSliceSelector: ({ name }) => { assert.ok(name, 'Missing slice for generated hook'); return { loading: false }; },
    },
    '@/shared/utils': {}, '@/storage/provider-slices': storage, '@/storage': storage,
    './IntegrationRegistryModal': { IntegrationRegistryModal: 'RegistryModal' },
    './IntegrationRegistryForm': { IntegrationRegistryForm: 'RegistryForm' },
  };
  const { IntegrationRegistry } = generatedModule(page, 'IntegrationRegistry.jsx', dependencies);
  const rendered = elements(IntegrationRegistry());
  const buttons = rendered.filter((node) => node.type === 'Button').map((node) => node.props.children);
  assert.deepEqual(buttons, [['create', 'Добавить'], ['update', 'Редактировать'], ['delete', 'Удалить']]
    .filter(([key]) => config.methods[key]).map(([, label]) => label));
  const table = rendered.find((node) => node.type === 'TableElement');
  assert.equal(typeof table.props.onDoubleClick, config.methods.update ? 'function' : 'undefined');
  if (!modal) return;
  const { IntegrationRegistryModal } = generatedModule(modal, 'IntegrationRegistryModal.jsx', dependencies);
  const { IntegrationRegistryForm } = generatedModule(formContent, 'IntegrationRegistryForm.jsx', dependencies);
  const cases = testCases ?? [
    { operation: 'create', editedRow: {}, expectedBody: { scaption: null, nactive: 0 } },
    { operation: 'update', editedRow: { id: 42, scaption: 'Тест', nactive: 1 }, values: { scaption: 'Изменено' },
      expectedBody: { scaption: 'Изменено', nactive: 1 } },
  ];
  for (const { operation, editedRow, values, changes: scriptedChanges = [], expectedBody, expectedError, visibleFields, expectNoRequest } of cases) {
    stateIndex = 0;
    hookState = [];
    stateWrites = [];
    const snapshot = structuredClone(editedRow);
    const renderModal = () => { stateIndex = 0; return IntegrationRegistryModal({ editedRow }); };
    let modalTree = renderModal();
    assert.equal(stateIndex, 1, 'Modal keeps its local state in one object');
    const formProps = () => elements(modalTree).find((node) => node.type === 'RegistryForm').props;
    for (const change of [...Object.entries(values ?? {}).map(([name, value]) => ({ name, value })), ...scriptedChanges]) {
      if (change.reset) formProps().onReset(change.name);
      else if (change.select !== undefined) {
        const input = elements(IntegrationRegistryForm(formProps())).find((node) => node.props?.name === change.name && node.type === 'Input');
        assert.equal(input.props.type, 'select');
        input.props.onChange({ target: { name: change.name, value: change.select } });
      } else formProps().onChange(change.name, change.value);
      modalTree = renderModal();
      assert.equal(stateIndex, 1);
    }
    if (visibleFields) {
      const changes = [];
      const inputs = elements(IntegrationRegistryForm({ ...formProps(),
        onChange: (name, value) => changes.push({ name, value }) }))
        .filter((node) => ['Input', 'CustomInput'].includes(node.type));
      assert.deepEqual(inputs.map((node) => node.props.name), visibleFields);
      for (const input of inputs.filter((node) => node.props.type === 'file')) {
        assert.equal(input.props.multiple, true);
        assert.equal(input.props.value, undefined);
        const selected = { name: 'selected.csv' };
        input.props.onChange({ target: { name: input.props.name, files: { 0: selected, length: 1 } } });
        assert.deepEqual(changes.pop(), { name: input.props.name, value: [selected] });
      }
    }
    const form = elements(modalTree).find((node) => node.type === 'form');
    const before = dispatched.length;
    await form.props.onSubmit({ preventDefault() {} });
    assert.deepEqual(editedRow, snapshot, 'Editing must not mutate the loaded record');
    if (expectedError) {
      assert.equal(dispatched.length, before, 'Invalid form must not dispatch');
      assert.ok(stateWrites.some((write) => expectedError.test(JSON.stringify(write.value.errors))));
      assert.ok(!values?.afiles?.some((file) => file.fail) || hookState[0].saving === false);
      continue;
    }
    if (!config.methods[operation] || expectNoRequest) {
      assert.equal(dispatched.length, before, 'Disabled or unchanged form must not dispatch');
      if (expectNoRequest) assert.ok(hookState[0].isOpen === false, 'Unchanged form closes without a request');
      continue;
    }
    assert.equal(dispatched.length, before + 1);
    assert.equal(dispatched.at(-1).operation, operation);
    assert.deepEqual(rpcCalls.pop(), {
      method: config.methods[operation],
      query: { params: { ...(operation === 'update' ? { id: editedRow.id } : {}), ...expectedBody } },
    });
  }
}

async function checkGeneration(t, enabledMethods, fixture = {}) {
  const methodNames = fixture.methods ?? { get: 'sample.get', create: 'sample.post', update: 'sample.put', delete: 'sample.deleterecord' };
  if (!fixture.methods && enabledMethods.join(',') === 'get,update') methodNames.update = 'sample.patch';
  const expectedMethods = Object.fromEntries(enabledMethods.map((key) => [key, methodNames[key]]));
  const hasForm = enabledMethods.includes('create') || enabledMethods.includes('update');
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
  const swagger = fixture.swagger ?? swaggerFixture();
  if (methodNames.update === 'sample.patch') {
    swagger.paths['/rpc#put'].post.requestBody.content['application/json'].schema.properties.method.example = 'sample.patch';
  }
  for (const [url, pathItem] of Object.entries(swagger.paths)) {
    const method = pathItem.post.requestBody.content['application/json'].schema.properties.method.example;
    if (!Object.values(expectedMethods).includes(method)) delete swagger.paths[url];
  }
  await writeFile(preload, `globalThis.fetch=async()=>new Response(${JSON.stringify(JSON.stringify(swagger))});\n`);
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
  installQuickInput(vscode);
  const output = { clear() {}, append() {}, appendLine() {}, show() {} };
  let config;
  if (fixture.direct) {
    const { describeSwagger } = await import('../generator/swagger.mjs');
    const { defaultColumns, defaultFields, buildConfig } = require('../registry-form-model.cjs');
    const metadata = describeSwagger(swagger);
    const result = buildConfig({ name: 'IntegrationRegistry', title: 'Проверка интеграции',
      parentRouteName: 'REFS_NORMATIVE', route: '/refs/normative/integration-registry',
      swaggerUrl: 'http://fixture.invalid/api', methods: expectedMethods,
      columns: defaultColumns(metadata, expectedMethods), fields: defaultFields(metadata, expectedMethods),
    }, [{ title: 'Нормативные', path: '/refs/normative', routeName: 'REFS_NORMATIVE' }], metadata, 'http://fixture.invalid/api');
    assert.equal(Object.keys(result.errors).length, 0);
    config = result.config;
    vscode.window.showOpenDialog = async () => { throw new Error('JSON не должен запрашиваться'); };
    vscode.window.showSaveDialog = async () => { throw new Error('JSON не должен сохраняться'); };
  } else {
    await createConfigWizard(vscode, output)();
    assert.deepEqual(errors, []);
    config = JSON.parse(await readFile(target, 'utf8'));
    assert.deepEqual(config.methods, expectedMethods);
    if (hasForm) {
      assert.ok(config.form.fields.length);
      if (!fixture.swagger) assert.equal(config.form.fields[1].input, 'checkbox');
    } else assert.equal(config.form, undefined);
  }
  for (const [file, content] of originals) assert.equal(await readFile(path.join(root, file), 'utf8'), content);
  const page = path.join(root, 'src/views/IntegrationRegistry/IntegrationRegistry.jsx');
  await assert.rejects(access(page));
  const command = createRegistryCommand(vscode, output, { async show(text) { previews.push(text); } });
  await command(fixture.direct ? { config, projectRoot: root } : {});
  assert.deepEqual(errors, []);
  assert.ok(opened.includes(page));
  const pageContent = await readFile(page, 'utf8');
  assert.ok(pageContent.includes('getIntegrationRegistry'));
  const service = await readFile(path.join(root, 'src/services/IntegrationRegistry.service.js'), 'utf8');
  const provider = await readFile(path.join(root, 'src/storage/provider-slices/providerSlices.ts'), 'utf8');
  const prefixByMethod = { get: 'get', create: 'post', update: 'patch', delete: 'delete' };
  for (const [method, prefix] of Object.entries(prefixByMethod)) {
    const enabled = enabledMethods.includes(method);
    assert.equal(service.includes('export const ' + prefix + 'IntegrationRegistry'), enabled, 'service: ' + method);
    assert.equal(provider.includes(prefix + 'IntegrationRegistry: createSlice'), enabled, 'thunk: ' + method);
    assert.equal(provider.includes(prefix.toUpperCase() + '_INTEGRATIONREGISTRY:'), enabled, 'slice: ' + method);
  }
  for (const [method, label] of [['create', 'Добавить'], ['update', 'Редактировать'], ['delete', 'Удалить']]) {
    assert.equal(pageContent.includes(label), enabledMethods.includes(method), 'button: ' + label);
  }
  assert.equal(pageContent.includes('onDoubleClick={handleEdit}'), enabledMethods.includes('update'));
  assert.equal(pageContent.includes('DELETE_INTEGRATIONREGISTRY'), enabledMethods.includes('delete'));
  assert.equal(pageContent.includes("import { IntegrationRegistryModal }"), hasForm);
  const generated = new Map([
    [page, pageContent],
    [path.join(root, 'src/services/IntegrationRegistry.service.js'), service],
    [path.join(root, 'src/models/IntegrationRegistry.model.jsx'), await readFile(path.join(root, 'src/models/IntegrationRegistry.model.jsx'), 'utf8')],
    [path.join(root, 'src/storage/provider-slices/providerSlices.ts'), provider],
  ]);
  for (const suffix of ['Form', 'Modal']) {
    const file = path.join(root, `src/views/IntegrationRegistry/IntegrationRegistry${suffix}.jsx`);
    if (hasForm) generated.set(file, await readFile(file, 'utf8'));
    else await assert.rejects(access(file), { code: 'ENOENT' });
  }
  if (hasForm) {
    const modal = generated.get(path.join(root, 'src/views/IntegrationRegistry/IntegrationRegistryModal.jsx'));
    assert.equal(modal.includes('providerSliceThunks.postIntegrationRegistry'), enabledMethods.includes('create'));
    assert.equal(modal.includes('providerSliceThunks.patchIntegrationRegistry'), enabledMethods.includes('update'));
  }
  for (const [file, content] of generated) {
    const parsed = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
    assert.equal(parsed.parseDiagnostics.length, 0, 'Generated syntax: ' + file);
  }
  await checkGeneratedRuntime(config, pageContent, service,
    generated.get(path.join(root, 'src/views/IntegrationRegistry/IntegrationRegistryModal.jsx')),
    generated.get(path.join(root, 'src/views/IntegrationRegistry/IntegrationRegistryForm.jsx')), fixture.cases);
  assert.ok((await readFile(path.join(root, 'src/shared/routes.ts'), 'utf8')).includes('component: IntegrationRegistry'));
  assert.ok(previews[0].includes('new:'));
  const snapshots = new Map();
  for (const file of originals.keys()) snapshots.set(file, await readFile(path.join(root, file), 'utf8'));
  await command(fixture.direct ? { config, projectRoot: root } : {});
  assert.deepEqual(errors, []);
  assert.ok(messages.some((message) => message.includes('уже создан')));
  for (const [file, content] of snapshots) assert.equal(await readFile(path.join(root, file), 'utf8'), content);
  await assert.rejects(access(path.join(root, 'tools')));
  await assert.rejects(access(path.join(root, 'node_modules')));
  if (fixture.direct) await assert.rejects(access(target));
}

test('Конфиг требует get и проверяет названия включённых необязательных методов', async () => {
  const { validateConfig } = await import('../generator/config.mjs');
  const config = {
    name: 'TestRegistry', title: 'Тест', route: '/refs/test', routeName: 'REFS_TEST', parentRouteName: 'REFS',
    swaggerUrl: 'http://fixture.invalid/api', methods: { get: 'sample.get' }, columns: [{ field: 'scaption' }],
  };
  assert.doesNotThrow(() => validateConfig(config));
  assert.throws(() => validateConfig({ ...config, methods: {} }), /methods.get/);
  for (const key of ['get', 'create', 'update', 'delete']) {
    for (const value of ['', '  ', null, false, 42]) {
      assert.throws(() => validateConfig({ ...config, methods: { ...config.methods, [key]: value } }),
        new RegExp('methods\\.' + key));
    }
  }
});

test('Форма единственной операции сохраняет проверку обязательных полей API', async () => {
  const { prepareForm } = await import('../generator/form.mjs');
  assert.deepEqual(prepareForm({ methods: { get: 'sample.get' } }, [], []), { create: [], update: [] });
  for (const operation of ['create', 'update']) {
    const config = { methods: { get: 'sample.get', [operation]: 'sample.save' }, form: {
      fields: [{ field: 'scaption', input: 'text' }],
    } };
    const schema = [
      { name: 'scaption', label: 'Название', type: 'string', required: false },
      { name: 'snumber', label: 'Номер', type: 'string', required: true },
      ...(operation === 'update' ? [{ name: 'id', type: 'object', required: true }] : []),
    ];
    const inputs = operation === 'create' ? [schema, []] : [[], schema];
    assert.throws(() => prepareForm(config, ...inputs), /обязательные поля: snumber/);
    config.form.fields.push({ field: 'snumber', input: 'text' });
    const fields = prepareForm(config, ...inputs);
    assert.equal(fields[operation][1].required, true);
    assert.deepEqual(fields[operation === 'create' ? 'update' : 'create'], []);
    assert.equal(fields[operation][1].label, 'Номер');
  }
});

for (let mask = 0; mask < 8; mask += 1) {
  const enabled = ['get', ...['create', 'update', 'delete'].filter((_method, index) => mask & (1 << index))];
  test(`Мастер → CLI → создание и повторный запуск: ${enabled.join(' + ')}`, async (t) => {
    await checkGeneration(t, enabled);
  });
}

test('Разные поля создания и изменения: отображаются и отправляются только поля текущей операции', async (t) => {
  await checkGeneration(t, ['get', 'create', 'update', 'delete'], {
    swagger: disjointSwaggerFixture(), cases: [
      { operation: 'create', editedRow: {}, values: { scaption: 'Новая запись', count: '999' },
        expectedBody: { scaption: 'Новая запись' }, visibleFields: ['scaption'] },
      { operation: 'update', editedRow: { id: 42, scaption: 'Существующее название', count: 7 }, values: { count: '8' },
        expectedBody: { count: 8 }, visibleFields: ['count'] },
    ],
  });
});

test('userapi: создание и изменение работают с реальными разными схемами', async (t) => {
  await checkGeneration(t, ['get', 'create', 'update', 'delete'], {
    swagger: userSwaggerFixture(),
    methods: { get: 'adm_userapi.get', create: 'adm_userapi.post', update: 'adm_userapi.put', delete: 'adm_userapi.deleterecord' },
    cases: [
      { operation: 'create', editedRow: {}, expectedError: /Заполните поле/ },
      { operation: 'create', editedRow: {}, values: { scaption: 'Тест', sname: 'test', stabnum: '001' },
        expectedBody: { spassword: null, sremark: null, scaption: 'Тест', sname: 'test', stabnum: '001' },
        visibleFields: ['spassword', 'sremark', 'scaption', 'sname', 'stabnum'] },
      { operation: 'update', editedRow: { id: 42, scaption: 'Тест', sname: 'test', stabnum: '001', sremark: 'Текст', blocked: 0 },
        values: { sremark: 'Изменено' }, expectedBody: { sremark: 'Изменено', blocked: 0 }, visibleFields: ['spassword', 'sremark', 'blocked'] },
      { operation: 'update', editedRow: { id: 42, sremark: 'Текст', blocked: 0 }, expectNoRequest: true },
      { operation: 'update', editedRow: { id: 42, sremark: 'Текст', blocked: 0 }, values: { spassword: 'new-test-password' },
        expectedBody: { spassword: 'new-test-password', sremark: 'Текст', blocked: 0 } },
      { operation: 'update', editedRow: { id: 42, sremark: '', blocked: 0 },
        changes: [{ name: 'spassword', value: 'temporary-test-value' }, { name: 'spassword', value: '' }, { name: 'blocked', value: '1' }],
        expectedBody: { sremark: '', blocked: 1 } },
    ],
  });
});

test('datacarrier: обязательные файлы проверяются и передаются как sname/sdata в base64', async (t) => {
  const scalarValues = { snumber: 'Носитель', sremark: 'Проверка' };
  await checkGeneration(t, ['get', 'create', 'delete'], {
    swagger: dataCarrierSwaggerFixture(),
    methods: { get: 'edip_datacarrierapi.get', create: 'edip_datacarrierapi.post', delete: 'edip_datacarrierapi.deleterecord' },
    cases: [
      { operation: 'create', editedRow: {}, values: scalarValues, expectedError: /afiles.*Заполните поле/ },
      { operation: 'create', editedRow: {}, values: { ...scalarValues, afiles: [{ name: 'bad.csv', fail: true }] }, expectedError: /Не удалось прочитать файл/ },
      { operation: 'create', editedRow: {},
        values: { ...scalarValues, afiles: [{ name: 'данные.csv', base64: '0KLQtdGB0YI=' }, { name: 'empty.csv', base64: '' }] },
        expectedBody: { ...scalarValues, sinvoicenumber: null, dinvoicedate: null, ssupplier: null,
          afiles: [{ sname: 'данные.csv', sdata: '0KLQtdGB0YI=' }, { sname: 'empty.csv', sdata: '' }] },
        visibleFields: ['snumber', 'sinvoicenumber', 'afiles', 'sremark', 'dinvoicedate', 'ssupplier'] },
    ],
  });
});

test('Одинаковое поле с разными типами: режимы отправляют разные типы значений', async (t) => {
  const swagger = swaggerFixture();
  swagger.components.schemas.Input = { required: ['code'], properties: { code: { type: 'string' } } };
  swagger.components.schemas.Update = { required: ['id', 'code'], properties: {
    id: { type: 'object' }, code: { type: 'integer' },
  } };
  await checkGeneration(t, ['get', 'create', 'update'], { swagger, cases: [
    { operation: 'create', editedRow: {}, values: { code: '001' }, expectedBody: { code: '001' }, visibleFields: ['code'] },
    { operation: 'update', editedRow: { id: 42, code: 1 }, values: { code: '12' }, expectedBody: { code: 12 }, visibleFields: ['code'] },
    { operation: 'update', editedRow: { id: 42, code: 1 }, values: { code: '1.5' }, expectedError: /Введите целое число/ },
  ] });
});

test('Необязательные файлы без нового выбора пропускаются в запросе изменения', async (t) => {
  const swagger = dataCarrierSwaggerFixture();
  const sample = swaggerFixture();
  swagger.paths['/rpc#put'] = sample.paths['/rpc#put'];
  swagger.paths['/rpc#put'].post.requestBody.content['application/json'].schema.properties.method.example = 'edip_datacarrierapi.put';
  swagger.components.schemas.Update = { required: ['id'], properties: {
    id: { type: 'object' }, sremark: { type: 'string' }, afiles: swagger.components.schemas.Input.properties.afiles,
  } };
  await checkGeneration(t, ['get', 'update'], {
    swagger, methods: { get: 'edip_datacarrierapi.get', update: 'edip_datacarrierapi.put' }, cases: [
      { operation: 'update', editedRow: { id: 42, sremark: 'Текст', afiles: [{ sname: 'existing.csv', sdata: '' }] },
        values: { sremark: 'Изменено' }, expectedBody: { sremark: 'Изменено' }, visibleFields: ['sremark', 'afiles'] },
    ],
  });
});

test('Редактирование сохраняет загруженные значения и различает очистку и отсутствие изменения', async (t) => {
  const original = { scaption: 'Тест', empty: '', whitespace: '   ', nullableText: null, amount: 0, nactive: 0, flag: false };
  const row = { id: 42, ...original };
  await checkGeneration(t, ['get', 'update'], { swagger: preservationSwaggerFixture(), cases: [
    { operation: 'update', editedRow: row, expectNoRequest: true },
    { operation: 'update', editedRow: row, values: { scaption: 'Изменено' }, expectedBody: { ...original, scaption: 'Изменено' } },
    { operation: 'update', editedRow: row, values: { scaption: '' }, expectedBody: { ...original, scaption: null } },
    { operation: 'update', editedRow: row, values: { amount: '' }, expectedBody: { ...original, amount: null } },
    { operation: 'update', editedRow: row, changes: [{ name: 'scaption', value: 'Другое' }, { name: 'scaption', value: 'Тест' }], expectNoRequest: true },
    { operation: 'update', editedRow: row, changes: [{ name: 'amount', value: '123' }, { name: 'amount', value: '0' }], expectNoRequest: true },
    { operation: 'update', editedRow: row, values: { missingText: 'Новое' }, expectedBody: { ...original, missingText: 'Новое' } },
    { operation: 'update', editedRow: row, values: { missingText: '   ' }, expectNoRequest: true },
    { operation: 'update', editedRow: row, values: { missingNumber: '0' }, expectedBody: { ...original, missingNumber: 0 } },
    { operation: 'update', editedRow: row, changes: [{ name: 'missingCheckbox', select: 'unchecked' }], expectedBody: { ...original, missingCheckbox: false } },
    { operation: 'update', editedRow: row, changes: [{ name: 'missingNumericCheckbox', select: 'unchecked' }], expectedBody: { ...original, missingNumericCheckbox: 0 } },
    { operation: 'update', editedRow: row, changes: [{ name: 'missingCheckbox', select: 'checked' }, { name: 'missingCheckbox', select: '' }], expectNoRequest: true },
    { operation: 'update', editedRow: row,
      changes: [{ name: 'empty', value: 'Новый текст' }, { name: 'empty', value: '' }, { name: 'flag', value: true }],
      expectedBody: { ...original, flag: true } },
    { operation: 'update', editedRow: { ...row, nactive: null },
      changes: [{ name: 'nactive', select: 'unchecked' }], expectedBody: { ...original, nactive: 0 } },
    { operation: 'update', editedRow: { ...row, flag: null }, values: { scaption: 'Изменено' },
      expectedBody: { ...original, scaption: 'Изменено', flag: null } },
  ] });
});

test('Незагруженный обязательный флажок требует явного выбора, в том числе для значения false', async (t) => {
  await checkGeneration(t, ['get', 'update'], { swagger: preservationSwaggerFixture(true), cases: [
    { operation: 'update', editedRow: { id: 42, scaption: 'Тест' }, expectedError: /missingCheckbox.*Укажите новое значение/ },
    { operation: 'update', editedRow: { id: 42, scaption: 'Тест' }, changes: [{ name: 'missingCheckbox', select: 'unchecked' }],
      expectedBody: { scaption: 'Тест', missingCheckbox: false } },
  ] });
});


for (const methods of [['get'], ['get', 'create', 'update', 'delete']]) {
  test('Настройки формы → stdin → реестр без JSON: ' + methods.join(' + '), async (t) => {
    await checkGeneration(t, methods, { direct: true });
  });
}
