const test = require('node:test');
const assert = require('node:assert/strict');

const methods = { get: 'sample.get', create: 'sample.post', update: 'sample.put' };

test('Общий конфиг совместим с разными схемами и сохраняет обязательность по операциям', async () => {
  const { prepareForm } = await import('../generator/form.mjs');
  const fields = prepareForm({ methods, form: { fields: [
    { field: 'name', input: 'text', requiredOnCreate: true, requiredOnUpdate: false },
    { field: 'createOnly', input: 'text' }, { field: 'updateOnly', input: 'number' },
  ] } }, [
    { name: 'name', type: 'string', required: true }, { name: 'createOnly', type: 'string', required: true },
  ], [
    { name: 'id', type: 'object', required: true }, { name: 'name', type: 'string', required: false },
    { name: 'updateOnly', type: 'integer', required: true },
  ]);
  assert.deepEqual(fields.create.map((field) => field.field), ['name', 'createOnly']);
  assert.deepEqual(fields.update.map((field) => field.field), ['name', 'updateOnly']);
  assert.equal(fields.create[0].required, true);
  assert.equal(fields.update[0].required, false);
});

test('Одно имя можно настроить с разными типами для создания и изменения', async () => {
  const { prepareForm } = await import('../generator/form.mjs');
  const fields = prepareForm({ methods, form: { fields: [
    { field: 'code', operation: 'create', input: 'text', label: 'Код создания' },
    { field: 'code', operation: 'update', input: 'number', label: 'Код изменения' },
  ] } }, [{ name: 'code', type: 'string' }], [{ name: 'code', type: 'integer' }]);
  assert.equal(fields.create[0].input, 'text');
  assert.equal(fields.update[0].input, 'number');
  assert.equal(fields.update[0].label, 'Код изменения');
});

test('integerOnly не переносится из схемы изменения в схему создания', async () => {
  const { prepareForm } = await import('../generator/form.mjs');
  const fields = prepareForm({ methods, form: { fields: [{ field: 'amount', input: 'number' }] } },
    [{ name: 'amount', type: 'number' }], [{ name: 'amount', type: 'integer' }]);
  assert.equal(fields.create[0].integerOnly, false);
  assert.equal(fields.update[0].integerOnly, true);
});

test('Дубли в одной операции, неизвестные и отключённые операции отклоняются', async () => {
  const { prepareForm } = await import('../generator/form.mjs');
  const schema = [{ name: 'code', type: 'string' }];
  const field = { field: 'code', input: 'text' };
  assert.throws(() => prepareForm({ methods, form: { fields: [field, { ...field, operation: 'update' }] } }, schema, schema), /sample.put.*повторно/);
  assert.throws(() => prepareForm({ methods, form: { fields: [{ ...field, operation: 'other' }] } }, schema, schema), /operation/);
  assert.throws(() => prepareForm({ methods: { get: 'sample.get', create: 'sample.post' }, form: {
    fields: [{ ...field, operation: 'update' }],
  } }, schema, []), /операция update отключена/);
  assert.throws(() => prepareForm({ methods, form: { fields: [{ ...field, operation: 'update' }] } }, schema, []), /sample.put.*отсутствует/);
});

test('Обязательность проверяется для своей операции, files не применяется к произвольному массиву', async () => {
  const { prepareForm } = await import('../generator/form.mjs');
  const schema = [{ name: 'code', type: 'string', required: true }];
  assert.throws(() => prepareForm({ methods, form: { fields: [{ field: 'code', input: 'text', operation: 'create' }] } }, schema, schema), /sample.put.*обязательные поля: code/);
  assert.throws(() => prepareForm({ methods, form: { fields: [{ field: 'files', input: 'files' }] } },
    [{ name: 'files', type: 'array' }], []), /files ожидает массив объектов/);
});
