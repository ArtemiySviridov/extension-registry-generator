function swaggerFixture() {
  const response = (result) => ({ 200: { content: { 'application/json': { schema: {
    type: 'object', properties: { result },
  } } } } });
  const operation = (method, schema, result) => ({ post: {
    summary: method,
    requestBody: { content: { 'application/json': { schema: { type: 'object', properties: {
      method: { type: 'string', example: method }, params: { type: 'array', items: schema },
    } } } } },
    responses: response(result),
  } });
  const input = { type: 'object', properties: {
    scaption: { type: 'string', description: 'Название' },
    nactive: { type: 'integer', description: 'Используется', enum: ['0', '1'] },
  } };
  const row = { type: 'object', properties: { id: { type: 'object' }, ...input.properties } };
  const paths = {
    '/rpc#get': operation('sample.get', { type: 'object', properties: {} }, {
      type: 'object', properties: { content: { type: 'array', items: { $ref: '#/components/schemas/Row' } } },
    }),
    '/rpc#post': operation('sample.post', { $ref: '#/components/schemas/Input' }, { $ref: '#/components/schemas/Row' }),
    '/rpc#put': operation('sample.put', { $ref: '#/components/schemas/Update' }, { $ref: '#/components/schemas/Row' }),
    '/rpc#delete': operation('sample.deleterecord', { type: 'array', items: { type: 'object' } }, {
      type: 'object', properties: { naccepted: { type: 'integer' }, nrejected: { type: 'integer' } },
    }),
  };
  return { paths, components: { schemas: { Row: row, Input: input,
    Update: { type: 'object', required: ['id'], properties: { id: { type: 'object' }, ...input.properties } },
  } } };
}

const metadata = {
  methods: [
    { method: 'sample.get', summary: 'Список', rowFields: [
      { name: 'id', label: 'ID', type: 'object' },
      { name: 'scaption', label: 'Название', type: 'string' },
      { name: 'nactive', label: 'Используется', type: 'integer' },
    ], inputFields: [], deleteResult: false },
    { method: 'sample.post', summary: 'Добавление', rowFields: null, inputFields: [
      { name: 'scaption', label: 'Название', type: 'string', required: false },
      { name: 'nactive', label: 'Используется', type: 'integer', required: false, enum: ['0', '1'] },
    ], deleteResult: false },
    { method: 'sample.put', summary: 'Изменение', rowFields: null, inputFields: [
      { name: 'id', type: 'object', required: true },
      { name: 'scaption', label: 'Название', type: 'string', required: false },
      { name: 'nactive', label: 'Используется', type: 'integer', required: false, enum: ['0', '1'] },
    ], deleteResult: false },
    { method: 'sample.deleterecord', summary: 'Удаление', rowFields: null, inputFields: null, deleteResult: true },
  ],
};

module.exports = { swaggerFixture, metadata };
