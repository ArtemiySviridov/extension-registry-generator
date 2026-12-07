const test = require('node:test');
const assert = require('node:assert/strict');
const { swaggerFixture } = require('./swagger-fixture.cjs');
const { dataCarrierSwaggerFixture } = require('./api-regression-fixtures.cjs');

test('Swagger раскрывает файловый массив через $ref и сохраняет обязательность', async () => {
  const { getRequestFields } = await import('../generator/swagger.mjs');
  const fields = getRequestFields(dataCarrierSwaggerFixture(), 'edip_datacarrierapi.post');
  const files = fields.find((field) => field.name === 'afiles');
  assert.equal(files.required, true);
  assert.deepEqual(files.fileArray, { nameField: 'sname', dataField: 'sdata' });
});

test('Произвольные массивы и файлы с дополнительными обязательными свойствами не принимаются за files', async () => {
  const { getRequestFields } = await import('../generator/swagger.mjs');
  for (const change of [
    (schema) => { schema.properties.sdata.format = ''; },
    (schema) => { schema.properties.sname.type = 'integer'; },
    (schema) => { schema.properties.sdata.readOnly = true; },
    (schema) => { schema.required = ['id']; schema.properties.id = { type: 'string' }; },
  ]) {
    const document = dataCarrierSwaggerFixture();
    change(document.components.schemas.CsvFile);
    assert.equal(getRequestFields(document, 'edip_datacarrierapi.post').find((field) => field.name === 'afiles').fileArray, undefined);
  }
});

test('Ошибка конкретного поля не скрывает остальные поля и метод', async () => {
  const { describeSwagger } = await import('../generator/swagger.mjs');
  for (const schema of [
    { $ref: '#/components/schemas/Missing' },
    { $ref: '#/components/schemas/Cycle' },
    { allOf: [{ type: 'string' }] },
  ]) {
    const document = swaggerFixture();
    document.components.schemas.Cycle = { $ref: '#/components/schemas/Cycle' };
    document.components.schemas.Input.required = ['problem'];
    document.components.schemas.Input.properties.problem = schema;
    const method = describeSwagger(document).methods.find((entry) => entry.method === 'sample.post');
    assert.ok(method.inputFields.some((field) => field.name === 'scaption' && field.type === 'string'));
    const field = method.inputFields.find((entry) => entry.name === 'problem');
    assert.equal(field.required, true);
    assert.equal(field.type, 'unknown');
    assert.match(field.schemaError, /Не найдена схема|циклическая ссылка|allOf/);
  }
});

test('Свойства без явного type распознаются как объект; readOnly не попадает в запрос', async () => {
  const { getRequestFields } = await import('../generator/swagger.mjs');
  const document = swaggerFixture();
  document.components.schemas.Input.properties.object = { properties: { code: { type: 'string' } } };
  document.components.schemas.Input.properties.serverValue = { type: 'string', readOnly: true };
  const fields = getRequestFields(document, 'sample.post');
  assert.equal(fields.find((field) => field.name === 'object').type, 'object');
  assert.equal(fields.some((field) => field.name === 'serverValue'), false);
});
