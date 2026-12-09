const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

const elements = (node) => !node || typeof node !== 'object' ? []
  : [node, ...[node.props?.children].flat(Infinity).flatMap(elements)];

async function fixture() {
  const { buildModal } = await import('../generator/modal.mjs');
  const fields = ['first', 'second'].map((field) => ({ field, label: field, input: 'text', required: true }));
  const source = buildModal({ name: 'TestRegistry', title: 'Тест', methods: { create: 'sample.post' } }, { create: fields, update: [] });
  const { outputText } = ts.transpileModule(source, {
    fileName: 'TestRegistryModal.jsx',
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  let state;
  let calls = 0;
  let resolveSave;
  let rejectSave;
  const writes = [];
  const saved = [];
  const jsx = (type, props) => ({ type, props });
  const dependencies = {
    react: { useState: (initial) => {
      calls++;
      state ??= initial();
      return [state, (updater) => {
        assert.equal(typeof updater, 'function');
        state = updater(state);
        writes.push(state);
      }];
    } },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-redux': { useDispatch: () => (action) => {
      assert.deepEqual(action.postBody, { first: 'Первое', second: 'Второе' });
      return { unwrap: () => new Promise((resolve, reject) => { resolveSave = resolve; rejectSave = reject; }) };
    } },
    '@/components': {
      ...Object.fromEntries(['Button', 'Modal', 'ModalHeader', 'ModalBody', 'ModalFooter'].map((name) => [name, name])),
      Toast: { success() {}, error: (message) => assert.fail(message) },
    },
    '@/storage': { providerSliceThunks: { postTestRegistry: ({ query }) => query } },
    './TestRegistryForm': { TestRegistryForm: 'RegistryForm' },
  };
  const exports = {};
  new Function('require', 'exports', outputText)((name) => dependencies[name], exports);
  const render = () => {
    calls = 0;
    const tree = elements(exports.TestRegistryModal({ editedRow: {}, onSaved: (result) => saved.push(result) }));
    assert.equal(calls, 1);
    return tree;
  };
  const form = () => render().find((node) => node.type === 'RegistryForm').props;
  const submit = () => render().find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
  render();
  return { form, submit, render, state: () => state, writes, saved,
    resolve: (value) => resolveSave(value), reject: (error) => rejectSave(error) };
}

test('Ввод и сброс поля обновляют значение, признак изменения и его ошибку вместе', async () => {
  const f = await fixture();
  await f.submit();
  assert.deepEqual(Object.keys(f.state().errors), ['first', 'second']);
  const previous = f.state();
  let writes = f.writes.length;
  f.form().onChange('first', 'Первое');
  assert.equal(f.writes.length, writes + 1);
  assert.equal(f.state().values.first, 'Первое');
  assert.equal(f.state().changedFields.first, true);
  assert.deepEqual(Object.keys(f.state().errors), ['second']);
  assert.equal(f.state().isOpen, true);
  assert.equal(f.state().saving, false);
  assert.equal(previous.values.first, '');
  assert.ok(previous.errors.first);
  writes = f.writes.length;
  f.form().onReset('first');
  assert.equal(f.writes.length, writes + 1);
  assert.equal(f.state().values.first, '');
  assert.equal(f.state().changedFields.first, false);
  assert.deepEqual(Object.keys(f.state().errors), ['second']);
  assert.deepEqual(f.state().initialValues, {});
});

for (const fails of [false, true]) {
  test('Завершение сохранения сохраняет введённые значения: ' + (fails ? 'ошибка API' : 'успех'), async () => {
    const f = await fixture();
    f.form().onChange('first', 'Первое');
    f.form().onChange('second', 'Второе');
    const pending = f.submit();
    assert.equal(f.state().saving, true);
    assert.equal(f.form().disabled, true);
    if (fails) f.reject({ details: [{ field: 'first', message: 'Уже существует' }] });
    else f.resolve({ id: 42 });
    await pending;
    assert.equal(f.state().saving, false);
    assert.equal(f.state().isOpen, fails);
    assert.deepEqual(f.state().values, { first: 'Первое', second: 'Второе' });
    if (fails) {
      assert.deepEqual(f.state().errors, { first: 'Уже существует' });
      assert.deepEqual(f.saved, []);
      f.form().onChange('first', 'Другое');
      assert.deepEqual(f.state().errors, {});
      assert.equal(f.state().values.second, 'Второе');
    } else assert.deepEqual(f.saved, [{ id: 42 }]);
  });
}
