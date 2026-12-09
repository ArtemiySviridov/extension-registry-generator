const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

const elements = (node) => !node || typeof node !== 'object' ? []
  : [node, ...[node.props?.children].flat(Infinity).flatMap(elements)];

async function fixture(methods) {
  const { buildPage } = await import('../generator/page.mjs');
  const source = buildPage({ name: 'TestRegistry', methods });
  const { outputText } = ts.transpileModule(source, {
    fileName: 'TestRegistry.jsx',
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  let stateIndex = 0;
  let refIndex = 0;
  let effect;
  const states = [];
  const refs = [];
  const writes = [];
  const requests = [];
  const notifications = [];
  const jsx = (type, props) => ({ type, props });
  const dependencies = {
    react: {
      useState(initial) {
        const index = stateIndex++;
        if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
        return [states[index], (updater) => {
          assert.equal(typeof updater, 'function');
          const before = states[index];
          states[index] = updater(before);
          writes.push({ before, after: states[index] });
        }];
      },
      useCallback: (callback) => callback,
      useRef(initial) {
        const index = refIndex++;
        return refs[index] ??= { current: initial };
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-redux': { useDispatch: () => (action) => {
      if (action.operation === 'abort') return;
      if (action.operation === 'delete') return { unwrap: async () => ({ naccepted: 1, nrejected: 0 }) };
      assert.equal(action.operation, 'get');
      return { unwrap: () => new Promise((resolve) => requests.push({ resolve })) };
    } },
    '@/components': {
      ...Object.fromEntries(['Button', 'ButtonToolbar', 'Card', 'Container', 'RefreshButton', 'TableElement', 'YesNoModal'].map((name) => [name, name])),
      Toast: { success() {}, error: (message) => notifications.push(message) },
    },
    '@/models': { MIN_HEIGHT_MAIN_CARD: 200, pageSizeList: [{ value: 20 }] },
    '@/models/TestRegistry.model': { TestRegistryColumnDefs: () => [] },
    '@/shared': {
      useDataParams: () => [{ page: 1, size: 20 }, () => {}],
      useDeepCompareEffect: (callback) => { effect = callback; },
      useLazyRef: (factory) => ({ current: factory() }),
      useSliceSelector: () => ({ loading: false }),
    },
    '@/shared/utils': { generateGetQueryParams: ({ params }) => params },
    '@/storage/provider-slices': {
      PROVIDER_SLICE_NAMES: { GET_TESTREGISTRY: 'get', DELETE_TESTREGISTRY: 'delete' },
      providerSliceThunks: {
        getTestRegistry: () => ({ operation: 'get' }),
        deleteTestRegistry: () => ({ operation: 'delete' }),
      },
      abortSlice: () => ({ operation: 'abort' }),
    },
    './TestRegistryModal': { TestRegistryModal: 'RegistryModal' },
  };
  const exports = {};
  new Function('require', 'exports', outputText)((name) => {
    assert.ok(Object.hasOwn(dependencies, name), name);
    return dependencies[name];
  }, exports);
  const render = () => {
    stateIndex = 0;
    refIndex = 0;
    const tree = elements(exports.TestRegistry());
    assert.equal(stateIndex, 1, 'Page keeps local state in one object');
    return tree;
  };
  const node = (type) => render().find((item) => item.type === type);
  const button = (label) => render().find((item) => item.type === 'Button' && item.props.children === label);
  const load = () => { render(); return effect(); };
  const respond = async (rows, index = requests.length - 1) => {
    requests[index].resolve({ content: rows });
    await Promise.resolve();
  };
  render();
  return { render, node, button, load, respond, writes, notifications, state: () => states[0] };
}

for (let mask = 0; mask < 8; mask += 1) {
  const methods = Object.fromEntries(['get', ...['create', 'update', 'delete'].filter((_, index) => mask & (1 << index))]
    .map((key) => [key, 'sample.' + key]));
  test('Таблица обновляет данные и выбор вместе, сохраняя остальное состояние: ' + Object.keys(methods).join(', '), async () => {
    const f = await fixture(methods);
    f.node('TableElement').props.onClick({ id: 2 });
    f.node('RefreshButton').props.handleRefresh();
    const refresh = f.state().refreshId;
    f.load();
    assert.equal(f.state().data, null);
    assert.equal(f.state().selRow.id, 2);
    f.node('TableElement').props.onClick({ id: 3 });
    if (methods.create) f.button('Добавить').props.onClick();
    const rows = [{ id: 1 }, { id: 2 }, { id: 3, label: 'Обновлённая запись' }];
    const before = f.writes.length;
    await f.respond(rows);
    assert.equal(f.writes.length, before + 1);
    assert.equal(f.state().data.content, rows);
    assert.equal(f.state().selRow, rows[2]);
    assert.equal(f.state().refreshId, refresh);
    if (methods.create) {
      assert.equal(f.state().isOpenModal, true);
      f.node('RegistryModal').props.onClosed();
      assert.equal(f.state().isOpenModal, false);
      assert.deepEqual(f.state().editedRow, {});
      assert.equal(f.state().data.content, rows);
    }
    if (methods.update) {
      f.button('Редактировать').props.onClick();
      assert.equal(f.node('RegistryModal').props.editedRow, rows[2]);
      f.node('RegistryModal').props.onClosed();
    }
    if (methods.create) {
      f.button('Добавить').props.onClick();
      assert.deepEqual(f.node('RegistryModal').props.editedRow, {});
      f.node('RegistryModal').props.onClosed();
    }
    f.load();
    await f.respond([rows[0]]);
    assert.equal(f.state().selRow, rows[0]);
    f.load();
    await f.respond([]);
    assert.deepEqual(f.state().selRow, {});
    assert.deepEqual(f.notifications, []);
  });
}

test('Ответ отменённой загрузки не затирает более свежие данные и выбор', async () => {
  const f = await fixture({ get: 'sample.get' });
  const cleanup = f.load();
  cleanup();
  f.load();
  const rows = [{ id: 4 }];
  await f.respond(rows, 1);
  const writes = f.writes.length;
  await f.respond([{ id: 1 }], 0);
  assert.equal(f.writes.length, writes);
  assert.equal(f.state().data.content, rows);
  assert.equal(f.state().selRow, rows[0]);
});

test('Удаление сохраняет новый выбор и состояние модального окна', async () => {
  const f = await fixture({ get: 'sample.get', create: 'sample.post', delete: 'sample.delete' });
  f.node('TableElement').props.onClick({ id: 2 });
  f.button('Удалить').props.onClick();
  f.node('TableElement').props.onClick({ id: 3 });
  f.button('Добавить').props.onClick();
  await f.node('YesNoModal').props.onYesClick();
  assert.equal(f.state().selRow.id, 3);
  assert.equal(f.state().isOpenModal, true);
  assert.equal(f.state().refreshId, 1);
  f.button('Удалить').props.onClick();
  await f.node('YesNoModal').props.onYesClick();
  assert.deepEqual(f.state().selRow, {});
  assert.equal(f.state().isOpenModal, true);
});
