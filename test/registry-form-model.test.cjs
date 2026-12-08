const test = require('node:test');
const assert = require('node:assert/strict');
const { metadata, swaggerFixture } = require('./swagger-fixture.cjs');
const { userSwaggerFixture, dataCarrierSwaggerFixture, disjointSwaggerFixture } = require('./api-regression-fixtures.cjs');
const { defaultMethods, defaultColumns, defaultFields, buildConfig } = require('../registry-form-model.cjs');

const sections = [{ title: 'Нормативные', path: '/refs/normative', routeName: 'REFS_NORMATIVE' }];
const url = 'http://fixture.invalid/api';
function draftFor(schema = metadata, methods = defaultMethods(schema)) {
  return { name: 'NewRegistry', title: 'Новый реестр', route: '/refs/normative/new-registry',
    parentRouteName: 'REFS_NORMATIVE', swaggerUrl: url, methods,
    columns: defaultColumns(schema, methods), fields: defaultFields(schema, methods) };
}

test('Форма → конфиг → проверки CLI: все комбинации операций и разные схемы полей', async () => {
  const { describeSwagger } = await import('../generator/swagger.mjs');
  const { prepareForm } = await import('../generator/form.mjs');
  const { validateConfig } = await import('../generator/config.mjs');
  for (const fixture of [swaggerFixture, userSwaggerFixture, dataCarrierSwaggerFixture, disjointSwaggerFixture]) {
    const schema = describeSwagger(fixture());
    for (let mask = 0; mask < 8; mask += 1) {
      const methods = defaultMethods(schema);
      ['create', 'update', 'delete'].forEach((key, index) => { if (!(mask & (1 << index))) methods[key] = ''; });
      const { config, errors } = buildConfig(draftFor(schema, methods), sections, schema, url);
      assert.deepEqual(Object.keys(errors), [], JSON.stringify(errors));
      validateConfig(config);
      const operation = (key) => schema.methods.find((entry) => entry.method === methods[key]);
      const fields = prepareForm(config, operation('create')?.inputFields ?? [], operation('update')?.inputFields ?? []);
      assert.equal(fields.create.length > 0, Boolean(methods.create));
      assert.equal(fields.update.length > 0, Boolean(methods.update));
    }
  }
});

test('Методы другого справочника не подставляются вместо отсутствующих', () => {
  const schema = structuredClone(metadata);
  schema.methods = schema.methods.filter((entry) => entry.method === 'sample.get' || entry.method === 'sample.deleterecord');
  schema.methods.push({ ...metadata.methods[1], method: 'other.post' });
  assert.equal(defaultMethods(schema).create, '');
});

test('Незагруженный и изменённый Swagger, неизвестные методы и поля не сохраняются', () => {
  const draft = draftFor();
  assert.ok(buildConfig(draft, sections, undefined, undefined).errors.swaggerUrl);
  assert.ok(buildConfig({ ...draft, swaggerUrl: url + '/new' }, sections, metadata, url).errors.swaggerUrl);
  draft.methods.update = 'sample.get';
  draft.columns[1].field = 'unknown';
  draft.fields.push({ field: 'unknown', label: 'Поле', input: 'text', enabled: true });
  const { config, errors } = buildConfig(draft, sections, metadata, url);
  assert.equal(config, undefined);
  assert.ok(errors['methods.update']);
  assert.ok(errors.columns);
  assert.ok(errors.fields);
});

test('Обязательные поля, пустые подписи, тип ввода и ширина проверяются до записи', () => {
  const schema = structuredClone(metadata);
  schema.methods[1].inputFields[0].required = true;
  const draft = draftFor(schema);
  draft.fields[0].enabled = false;
  draft.fields[1].input = 'text';
  draft.fields[1].label = ' ';
  draft.columns[1].width = 0;
  draft.columns[1].headerName = '';
  const { config, errors } = buildConfig(draft, sections, schema, url);
  assert.equal(config, undefined);
  assert.match(errors.fields, /scaption/);
  assert.ok(errors['column.scaption.width']);
  assert.ok(errors['column.scaption.headerName']);
  assert.ok(Object.keys(errors).some((key) => key.endsWith('.input')));
  assert.ok(Object.keys(errors).some((key) => key.endsWith('.label')));
});

test('Сохраняются только выбранные настройки, значения checkbox берутся из схемы', () => {
  const draft = draftFor();
  draft.fields[1].checkedValue = 'injected';
  draft.fields[1].requiredOnCreate = false;
  draft.fields[1].requiredOnUpdate = true;
  draft.fields[1].extra = 'ignored';
  draft.columns[2].enabled = false;
  const { config, errors } = buildConfig(draft, sections, metadata, url);
  assert.deepEqual(Object.keys(errors), []);
  assert.equal(config.columns.length, 1);
  assert.deepEqual(config.form.fields[1], { field: 'nactive', label: 'Используется', input: 'checkbox',
    checkedValue: 1, uncheckedValue: 0, requiredOnCreate: false, requiredOnUpdate: true });
  assert.equal(config.routeName, 'REFS_NORMATIVE_NEWREGISTRY');
});
