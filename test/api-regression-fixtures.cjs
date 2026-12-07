const { swaggerFixture } = require('./swagger-fixture.cjs');

// Request contracts reproduced from the supplied Swagger, without server addresses or records.
function userSwaggerFixture() {
  const document = swaggerFixture();
  for (const item of Object.values(document.paths)) {
    const method = item.post.requestBody.content['application/json'].schema.properties.method;
    method.example = method.example.replace('sample.', 'adm_userapi.');
  }
  const string = (description) => ({ type: 'string', description });
  document.components.schemas.Input = {
    required: ['sname', 'scaption', 'stabnum'], properties: {
      spassword: string('Пароль'), sremark: string('Примечание'), scaption: string('Наименование'),
      idfactory: { type: 'object', description: 'ID предприятия' }, sname: string('Логин'), stabnum: string('Табельный номер'),
    },
  };
  document.components.schemas.Update = { required: ['id'], properties: {
    spassword: string('Пароль'), id: { type: 'object' }, sremark: string('Примечание'),
    blocked: { type: 'integer', description: 'Заблокирован 0/1 - нет/да', format: 'int32' },
    idfactory: { type: 'object', description: 'ID предприятия' },
  } };
  document.components.schemas.Row = { properties: Object.fromEntries(
    Object.entries({ ...document.components.schemas.Input.properties, ...document.components.schemas.Update.properties })
      .filter(([name]) => name !== 'spassword'),
  ) };
  return document;
}

function dataCarrierSwaggerFixture() {
  const document = swaggerFixture();
  delete document.paths['/rpc#put'];
  for (const item of Object.values(document.paths)) {
    const method = item.post.requestBody.content['application/json'].schema.properties.method;
    method.example = method.example.replace('sample.', 'edip_datacarrierapi.');
  }
  document.components.schemas.CsvFile = { properties: {
    sname: { type: 'string', description: 'Наименование' },
    sdata: { type: 'string', description: 'Данные', format: 'byte' },
  } };
  document.components.schemas.Input = { required: ['snumber', 'sremark', 'afiles'], properties: {
    snumber: { type: 'string', description: 'Имя носителя' },
    sinvoicenumber: { type: 'string', description: 'Накладная номер' },
    afiles: { type: 'array', description: 'Вложенные файлы носителя данных', items: { $ref: '#/components/schemas/CsvFile' } },
    sremark: { type: 'string', description: 'Комментарий' },
    dinvoicedate: { type: 'string', description: 'Дата накладной', format: 'date' },
    ssupplier: { type: 'string', description: 'Поставщик' },
  } };
  document.components.schemas.Row = { properties: {
    id: { type: 'object' }, snumber: { type: 'string', description: 'Номер' }, sremark: { type: 'string', description: 'Комментарий' },
  } };
  return document;
}

function disjointSwaggerFixture() {
  const document = swaggerFixture();
  document.components.schemas.Input = { required: ['scaption'], properties: {
    scaption: { type: 'string', description: 'Название при добавлении' },
  } };
  document.components.schemas.Update = { required: ['id', 'count'], properties: {
    id: { type: 'object' }, count: { type: 'integer', description: 'Количество при изменении' },
  } };
  document.components.schemas.Row.properties.count = { type: 'integer', description: 'Количество' };
  return document;
}

function preservationSwaggerFixture(requiredCheckbox = false) {
  const document = swaggerFixture();
  const properties = {
    id: { type: 'object' }, scaption: { type: 'string' }, empty: { type: 'string' }, whitespace: { type: 'string' },
    nullableText: { type: 'string' }, amount: { type: 'number' }, nactive: { type: 'integer', enum: ['0', '1'] },
    flag: { type: 'boolean' }, missingText: { type: 'string' }, missingNumber: { type: 'number' },
    missingCheckbox: { type: 'boolean' }, missingNumericCheckbox: { type: 'integer', enum: ['0', '1'] },
  };
  document.components.schemas.Update = { properties, required: ['id', ...(requiredCheckbox ? ['missingCheckbox'] : [])] };
  document.components.schemas.Row = { properties: Object.fromEntries(Object.entries(properties).filter(([name]) => !name.startsWith('missing'))) };
  return document;
}

module.exports = { userSwaggerFixture, dataCarrierSwaggerFixture, disjointSwaggerFixture, preservationSwaggerFixture };
