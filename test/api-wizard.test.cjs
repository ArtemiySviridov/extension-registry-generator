const test = require('node:test');
const assert = require('node:assert/strict');
const { configureApi, inputOptions, urlError } = require('../api-wizard.cjs');
const { metadata } = require('./swagger-fixture.cjs');
const { userSwaggerFixture, dataCarrierSwaggerFixture, disjointSwaggerFixture } = require('./api-regression-fixtures.cjs');
const { installQuickInput } = require('./quick-input-mock.cjs');

function ui(overrides = {}) {
  return installQuickInput({ window: {
    showInputBox: async (options) => options.value || 'http://fixture.invalid/v3/api-docs',
    showQuickPick: async (items, options) => options.canPickMany ? items.filter((item) => item.picked) : options.activeItems[0] ?? items[0],
    ...overrides,
  } });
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
  const invalid = ui();
  assert.equal(await configureApi(invalid, async () => altered), undefined);
  assert.match(invalid.quickInputs.at(-1).placeholder, /idworkcenter/);
});

test('Обязательное поле нельзя исключить из выбора', async () => {
  const altered = structuredClone(metadata);
  altered.methods.find((item) => item.method === 'sample.post').inputFields[0].required = true;
  const base = ui();
  const original = base.window.showQuickPick;
  base.window.showQuickPick = async (items, options) => options.title === '11. Что заполнять в форме'
    ? items.filter((item) => item.candidate.create.name !== 'scaption') : original(items, options);
  assert.equal(await configureApi(base, async () => altered), undefined);
  assert.match(base.quickInputs.at(-1).placeholder, /Нельзя пропустить.*scaption/);
});

test('Пустой выбор колонок не создаёт конфиг', async () => {
  const base = ui();
  const original = base.window.showQuickPick;
  base.window.showQuickPick = async (items, options) => options.title === '10. Что показывать в таблице' ? [] : original(items, options);
  assert.equal(await configureApi(base, async () => metadata), undefined);
  assert.match(base.quickInputs.at(-1).placeholder, /хотя бы одну колонку/);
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

test('Смена метода создания после возврата сбрасывает старые поля и сохраняет колонки', async () => {
  const altered = structuredClone(metadata);
  altered.methods.find((item) => item.method === 'sample.put').inputFields.push({ name: 'count', type: 'integer', required: false });
  altered.methods.push({ method: 'other.post', inputFields: [{ name: 'count', type: 'integer', required: true }] });
  const base = ui();
  const choose = base.window.showQuickPick;
  let rewind = false;
  let changed = false;
  base.window.showQuickPick = async (items, options) => {
    if (options.step === 12 && !changed) {
      rewind = true;
      return { navigate: 'back' };
    }
    if (rewind) {
      if (options.step > 7) return { navigate: 'back' };
      changed = true;
      rewind = false;
      return items.find((item) => item.operation.method === 'other.post');
    }
    return choose(items, options);
  };
  const result = await configureApi(base, async () => altered);
  assert.equal(result.methods.create, 'other.post');
  assert.deepEqual(result.form.fields.map((field) => field.field), ['count', 'scaption', 'nactive']);
  assert.deepEqual(result.form.fields.slice(1).map((field) => field.operation), ['update', 'update']);
  assert.deepEqual(result.columns.map((column) => column.field), ['scaption', 'nactive']);
});

test('Смена Swagger после настройки сбрасывает все методы и поля; неизменный URL не загружается повторно', async () => {
  const other = structuredClone(metadata);
  for (const entry of other.methods) {
    entry.method = entry.method.replace('sample.', 'other.');
    for (const field of [...entry.rowFields ?? [], ...entry.inputFields ?? []]) {
      if (field.name === 'scaption') field.name = 'description';
    }
  }
  const base = ui();
  const choose = base.window.showQuickPick;
  let rewind = false;
  let changed = false;
  const urls = [];
  base.window.showInputBox = async (options) => {
    if (options.step === 5 && rewind) { changed = true; rewind = false; return 'http://other.invalid/api'; }
    return options.value || 'http://fixture.invalid/api';
  };
  base.window.showQuickPick = async (items, options) => {
    if (options.step === 12 && !changed) rewind = true;
    if (rewind) return { navigate: 'back' };
    return choose(items, options);
  };
  const result = await configureApi(base, async (url) => { urls.push(url); return urls.length === 1 ? metadata : other; });
  assert.deepEqual(urls, ['http://fixture.invalid/api', 'http://other.invalid/api']);
  assert.equal(result.methods.get, 'other.get');
  assert.deepEqual(result.columns.map((column) => column.field), ['description', 'nactive']);
  assert.deepEqual(result.form.fields.map((field) => field.field), ['description', 'nactive']);
});

test('Незавершённый выбор колонок сохраняется при возврате к методу удаления', async () => {
  const base = ui();
  const choose = base.window.showQuickPick;
  let visits = 0;
  base.window.showQuickPick = async (items, options) => {
    if (options.step === 10) {
      if (++visits === 1) return { navigate: 'back', selected: [items.find((item) => item.field.name === 'nactive')] };
      assert.deepEqual(items.filter((item) => item.picked).map((item) => item.field.name), ['nactive']);
    }
    return choose(items, options);
  };
  const result = await configureApi(base, async () => metadata);
  assert.deepEqual(result.columns.map((column) => column.field), ['nactive']);
});

test('Возврат внутри редактирования колонки восстанавливает ввод и не применяет незавершённую правку', async () => {
  const base = ui();
  const choose = base.window.showQuickPick;
  let menuVisits = 0;
  let widthVisits = 0;
  base.window.showQuickPick = async (items, options) => {
    if (options.step === 12) {
      if (++menuVisits === 1) return items.find((item) => item.column);
      assert.equal(items.find((item) => item.column).column.headerName, 'Название');
    }
    return choose(items, options);
  };
  let labelVisits = 0;
  base.window.showInputBox = async (options) => {
    if (options.title.startsWith('Подпись ')) {
      if (++labelVisits === 1) return 'Черновая подпись';
      assert.equal(options.value, 'Черновая подпись');
      return { navigate: 'back' };
    }
    if (options.title.startsWith('Ширина ')) {
      widthVisits += 1;
      return { navigate: 'back', value: '450' };
    }
    return options.value || 'http://fixture.invalid/api';
  };
  const result = await configureApi(base, async () => metadata);
  assert.equal(widthVisits, 1);
  assert.equal(result.columns[0].headerName, 'Название');
  assert.equal(result.columns[0].width, 200);
});

test('Ошибка загрузки Swagger позволяет исправить URL без потери мастера', async () => {
  const base = ui();
  let attempts = 0;
  const errors = [];
  base.window.showErrorMessage = async (message) => errors.push(message);
  base.window.showInputBox = async () => ++attempts === 1 ? 'http://bad.invalid/api' : 'http://fixed.invalid/api';
  const result = await configureApi(base, async (url) => {
    if (url.includes('bad.invalid')) throw new Error('HTTP 503');
    return metadata;
  });
  assert.equal(result.swaggerUrl, 'http://fixed.invalid/api');
  assert.match(errors[0], /HTTP 503/);
});

test('Только список: необязательные операции отключены, поля формы не спрашиваются', async () => {
  const altered = structuredClone(metadata);
  altered.methods = altered.methods.filter((item) => item.method === 'sample.get');
  const base = ui();
  const result = await configureApi(base, async () => altered);
  assert.deepEqual(result.methods, { get: 'sample.get' });
  assert.equal(result.form, undefined);
  assert.equal(base.quickInputs.some((input) => input.step === 11), false);
  assert.ok(result.columns.length);
});

for (const [missing, present, key] of [['post', 'put', 'update'], ['put', 'post', 'create']]) {
  test(`Без ${missing}: форма использует поля единственной операции ${present}`, async () => {
    const altered = structuredClone(metadata);
    altered.methods = altered.methods.filter((item) => item.method !== 'sample.' + missing);
    altered.methods.find((item) => item.method === 'sample.' + present).inputFields.push({
      name: 'snumber', label: 'Номер', type: 'string', required: true,
    });
    const base = ui();
    const result = await configureApi(base, async () => altered);
    assert.equal(result.methods[key], 'sample.' + present);
    assert.equal(result.methods[key === 'update' ? 'create' : 'update'], undefined);
    assert.deepEqual(result.form.fields.map((field) => field.field), ['scaption', 'nactive', 'snumber']);
  });
}

test('Операции другого API не выбираются автоматически вместо отсутствующих', async () => {
  const altered = structuredClone(metadata);
  for (const item of altered.methods) {
    if (item.method !== 'sample.get') item.method = item.method.replace('sample.', 'other.');
  }
  const result = await configureApi(ui(), async () => altered);
  assert.deepEqual(result.methods, { get: 'sample.get' });
  assert.equal(result.form, undefined);
});

test('Существующие операции можно отключить; Назад из настроек колонок пропускает поля формы', async () => {
  const base = ui();
  const choose = base.window.showQuickPick;
  let returned = false;
  base.window.showQuickPick = async (items, options) => {
    if ([7, 8, 9].includes(options.step)) return items.find((item) => !item.operation);
    if (options.step === 12 && !returned) {
      returned = true;
      return { navigate: 'back' };
    }
    return choose(items, options);
  };
  const result = await configureApi(base, async () => metadata);
  assert.deepEqual(result.methods, { get: 'sample.get' });
  assert.equal(result.form, undefined);
  assert.deepEqual(base.quickInputs.map((input) => input.step), [5, 6, 7, 8, 9, 10, 12, 10, 12]);
});

test('Отключение создания после настройки сбрасывает форму и сохраняет отключение при возврате', async () => {
  const base = ui();
  const choose = base.window.showQuickPick;
  let rewinding = false;
  let disabled = false;
  let checked = false;
  base.window.showQuickPick = async (items, options) => {
    if (options.step === 12 && !disabled) rewinding = true;
    if (rewinding) {
      if (options.step > 7) return { navigate: 'back' };
      rewinding = false;
      disabled = true;
      return items.find((item) => !item.operation);
    }
    if (disabled && !checked && options.step === 8) {
      checked = true;
      return { navigate: 'back' };
    }
    if (checked && options.step === 7) assert.equal(options.activeItems[0].operation, undefined);
    return choose(items, options);
  };
  const result = await configureApi(base, async () => metadata);
  assert.equal(result.methods.create, undefined);
  assert.equal(result.methods.update, 'sample.put');
  assert.equal(result.form.fields.length, 2);
});

test('При единственной операции обязательность настраивается только для неё', async () => {
  const altered = structuredClone(metadata);
  altered.methods = altered.methods.filter((item) => item.method !== 'sample.post');
  const base = ui();
  const choose = base.window.showQuickPick;
  let edited = false;
  base.window.showQuickPick = async (items, options) => {
    if (options.step === 12 && !edited) {
      edited = true;
      return items.find((item) => item.item?.field.field === 'scaption');
    }
    return choose(items, options);
  };
  assert.ok(await configureApi(base, async () => altered));
  assert.equal(base.quickInputs.some((input) => input.title.includes('при добавлении')), false);
  assert.equal(base.quickInputs.some((input) => input.title.includes('при изменении')), true);
});

test('Методы одного API могут иметь полностью разные поля формы', async () => {
  const { describeSwagger } = await import('../generator/swagger.mjs');
  const result = await configureApi(ui(), async () => describeSwagger(disjointSwaggerFixture()));
  assert.deepEqual(result.form.fields, [
    { field: 'scaption', input: 'text', label: 'Название при добавлении', operation: 'create' },
    { field: 'count', input: 'number', label: 'Количество при изменении', operation: 'update' },
  ]);
});

test('userapi: обязательные поля создания не требуются в изменении', async () => {
  const { describeSwagger } = await import('../generator/swagger.mjs');
  const result = await configureApi(ui(), async () => describeSwagger(userSwaggerFixture()));
  assert.equal(result.methods.create, 'adm_userapi.post');
  assert.equal(result.methods.update, 'adm_userapi.put');
  for (const name of ['scaption', 'sname', 'stabnum']) {
    assert.equal(result.form.fields.find((field) => field.field === name).operation, 'create');
  }
  assert.equal(result.form.fields.find((field) => field.field === 'blocked').operation, 'update');
});

test('Одинаковое имя с разными типами даёт отдельные настройки по операциям', async () => {
  const altered = structuredClone(metadata);
  altered.methods.find((item) => item.method === 'sample.post').inputFields.push({ name: 'code', type: 'string', required: true });
  altered.methods.find((item) => item.method === 'sample.put').inputFields.push({ name: 'code', type: 'integer', required: true });
  const result = await configureApi(ui(), async () => altered);
  assert.deepEqual(result.form.fields.filter((field) => field.field === 'code'), [
    { field: 'code', input: 'text', label: 'code', operation: 'create' },
    { field: 'code', input: 'number', label: 'code', operation: 'update' },
  ]);
});

test('datacarrier: afiles распознаётся как выбор файлов, snumber остаётся текстом', async () => {
  const { describeSwagger } = await import('../generator/swagger.mjs');
  const result = await configureApi(ui(), async () => describeSwagger(dataCarrierSwaggerFixture()));
  assert.equal(result.methods.update, undefined);
  assert.equal(result.form.fields.find((field) => field.field === 'afiles').input, 'files');
  assert.equal(result.form.fields.find((field) => field.field === 'snumber').input, 'text');
});

test('Ошибка обязательного сложного поля содержит метод, имя и причину', async () => {
  const altered = structuredClone(metadata);
  altered.methods.find((item) => item.method === 'sample.put').inputFields.push({ name: 'relation', type: 'object', required: true });
  const base = ui();
  assert.equal(await configureApi(base, async () => altered), undefined);
  assert.match(base.quickInputs.at(-1).placeholder, /sample.put → relation: для объекта/);
});

test('Ошибка чтения схемы метода видна при выборе, метод не исчезает из списка', async () => {
  const altered = structuredClone(metadata);
  const method = altered.methods.find((item) => item.method === 'sample.post');
  method.inputFields = null;
  method.inputError = 'Метод sample.post: не найдена схема входных параметров.';
  const base = ui();
  assert.equal(await configureApi(base, async () => altered), undefined);
  assert.match(base.quickInputs.at(-1).placeholder, /sample.post: не найдена схема/);
});
