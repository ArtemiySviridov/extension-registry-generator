const test = require('node:test');
const assert = require('node:assert/strict');
const { configureApi, inputOptions, urlError } = require('../api-wizard.cjs');
const { metadata } = require('./swagger-fixture.cjs');

function ui(overrides = {}) {
  return { window: {
    showInputBox: async (options) => options.value ?? 'http://fixture.invalid/v3/api-docs',
    showQuickPick: async (items, options) => options.canPickMany ? items.filter((item) => item.picked) : items[0],
    ...overrides,
  } };
}

test('URL должен вести к HTTP/HTTPS-спецификации без встроенных credentials', () => {
  assert.equal(urlError('http://fixture.invalid/v3/api-docs'), undefined);
  for (const url of ['file:///tmp/api.json', 'bad-url', 'https://user:password@example.com']) assert.ok(urlError(url));
});

test('Контролы определяются по обоим типам, числовой enum 0/1 даёт checkbox', () => {
  assert.deepEqual(inputOptions({ type: 'integer', enum: ['0', '1'] }, { type: 'integer' }), ['checkbox', 'number']);
  assert.deepEqual(inputOptions({ type: 'number' }, { type: 'integer' }), ['number']);
  assert.deepEqual(inputOptions({ type: 'boolean' }, { type: 'boolean' }), ['checkbox']);
  assert.deepEqual(inputOptions({ type: 'object' }, { type: 'object' }), []);
  assert.deepEqual(inputOptions({ type: 'string' }, { type: 'integer' }), []);
  assert.deepEqual(inputOptions({ type: 'integer', enum: [0, 1, 2] }, { type: 'integer' }), ['number']);
});

test('Методы и поля выбираются без предположений по именам колонок', async () => {
  const result = await configureApi(ui(), async () => metadata);
  assert.equal(result.methods.get, 'sample.get');
  assert.equal(result.methods.delete, 'sample.deleterecord');
  assert.equal(result.columns.some((column) => column.field === 'id'), false);
  assert.deepEqual(result.form.fields[1], { field: 'nactive', input: 'checkbox', label: 'Используется', checkedValue: 1, uncheckedValue: 0 });
});

for (const title of ['6. API: загрузить строки таблицы', '7. API: добавить новую запись', '8. API: сохранить изменения записи',
  '9. API: удалить запись', '10. Что показывать в таблице', '11. Что заполнять в форме', '12. Подписи и поведение полей']) {
  test(`Отмена шага «${title}» не возвращает частичный конфиг`, async () => {
    const base = ui();
    const original = base.window.showQuickPick;
    base.window.showQuickPick = async (items, options) => options.title === title ? undefined : original(items, options);
    assert.equal(await configureApi(base, async () => metadata), undefined);
  });
}

test('Обязательная связь останавливает настройку, optional-связь пропускается', async () => {
  const altered = structuredClone(metadata);
  for (const operation of altered.methods.filter((item) => /\.(post|put)$/.test(item.method))) {
    operation.inputFields.push({ name: 'idworkcenter', type: 'object', required: false });
  }
  assert.ok(await configureApi(ui(), async () => altered));
  altered.methods.find((item) => item.method === 'sample.post').inputFields.at(-1).required = true;
  await assert.rejects(configureApi(ui(), async () => altered), /idworkcenter/);
});

test('Обязательное поле нельзя исключить из выбора', async () => {
  const altered = structuredClone(metadata);
  altered.methods.find((item) => item.method === 'sample.post').inputFields[0].required = true;
  const base = ui();
  const original = base.window.showQuickPick;
  base.window.showQuickPick = async (items, options) => options.title === '11. Что заполнять в форме'
    ? items.filter((item) => item.candidate.create.name !== 'scaption') : original(items, options);
  await assert.rejects(configureApi(base, async () => altered), /Нельзя пропустить.*scaption/);
});

test('Пустой выбор колонок не создаёт конфиг', async () => {
  const base = ui();
  const original = base.window.showQuickPick;
  base.window.showQuickPick = async (items, options) => options.title === '10. Что показывать в таблице' ? [] : original(items, options);
  await assert.rejects(configureApi(base, async () => metadata), /хотя бы одну колонку/);
});

test('Подпись и ширину колонки можно уточнить', async () => {
  let edited = false;
  const base = ui();
  const original = base.window.showQuickPick;
  base.window.showQuickPick = async (items, options) => {
    if (options.title === '12. Подписи и поведение полей' && !edited) {
      edited = true;
      return items.find((item) => item.column);
    }
    return original(items, options);
  };
  base.window.showInputBox = async (options) => options.title.startsWith('Подпись ') ? 'Новое название'
    : options.title.startsWith('Ширина колонки') ? '350' : 'http://fixture.invalid/api';
  const result = await configureApi(base, async () => metadata);
  assert.deepEqual(result.columns[0], { field: 'scaption', headerName: 'Новое название', width: 350 });
});

test('Можно заменить checkbox числом и задать обязательность по режимам', async () => {
  let edited = false;
  const base = ui();
  const original = base.window.showQuickPick;
  base.window.showQuickPick = async (items, options) => {
    if (options.title === '12. Подписи и поведение полей' && !edited) {
      edited = true; return items.find((item) => item.item?.field.field === 'nactive');
    }
    if (options.title.startsWith('Как вводить ')) return items.find((item) => item.value === 'number');
    if (options.title.includes('при добавлении')) return items.find((item) => item.value === true);
    if (options.title.includes('при изменении')) return items.find((item) => item.value === false);
    return original(items, options);
  };
  const result = await configureApi(base, async () => metadata);
  assert.deepEqual(result.form.fields[1], { field: 'nactive', input: 'number', label: 'Используется', requiredOnCreate: true, requiredOnUpdate: false });
});
