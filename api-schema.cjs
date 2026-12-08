const urlError = (value) => {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? undefined : 'Укажите HTTP/HTTPS-адрес JSON Swagger без логина и пароля в URL.';
  } catch { return 'Укажите полный адрес JSON Swagger, например http://server/extension/v3/api-docs.'; }
};

const INPUT_PRESENTATION = {
  text: { label: 'Текстовое поле', description: 'Название, код или другая строка текста' },
  number: { label: 'Числовое поле', description: 'Ввод целого или дробного числа' },
  checkbox: { label: 'Флажок «Да / Нет»', description: 'Включено или выключено' },
  files: { label: 'Выбор файлов', description: 'Имя и содержимое выбранных файлов отправляются в API' },
};

function binaryEnum(field) {
  if (!Array.isArray(field.enum)) return false;
  const values = new Set(field.enum.map(Number));
  return values.size === 2 && values.has(0) && values.has(1) &&
    field.enum.every((value) => value === 0 || value === 1 || value === '0' || value === '1');
}

function inputOptions(create, update) {
  if ([create, update].some((field) => field.schemaError)) return [];
  if ([create, update].every((field) => field.type === 'array' && field.fileArray)) return ['files'];
  if (create.type === 'string' && update.type === 'string') return ['text'];
  if (create.type === 'boolean' && update.type === 'boolean') return ['checkbox'];
  if ([create, update].every((field) => ['number', 'integer'].includes(field.type))) {
    const hasBinaryEnum = [create, update].some(binaryEnum);
    const compatible = [create, update].every((field) => !field.enum || binaryEnum(field));
    return hasBinaryEnum && compatible ? ['checkbox', 'number'] : ['number'];
  }
  return [];
}
const fieldKey = (field) => JSON.stringify([field.operation ?? null, field.field ?? field.name]);
const operationLabel = (operation) => operation === 'create' ? 'добавление' : 'изменение';

function formCandidates(create, update) {
  if (!create && !update) return { candidates: [], required: new Set() };
  const operations = { create, update };
  const unsupported = [];
  for (const [mode, entry] of Object.entries(operations)) {
    if (!entry) continue;
    if (!Array.isArray(entry.inputFields)) throw new Error(entry.inputError || `Метод ${entry.method}: не удалось прочитать поля запроса.`);
    for (const field of entry.inputFields.filter((field) => field.required && !(mode === 'update' && field.name === 'id'))) {
      if (field.name === 'id' || !inputOptions(field, field).length) {
        const reason = field.name === 'id' ? 'id нельзя вводить вручную в форме'
          : field.schemaError || (field.type === 'array' ? 'массив этой структуры не поддерживается формой'
            : field.type === 'object' ? 'для объекта нужен отдельный элемент выбора или ввода'
              : `неподдерживаемый тип ${field.type}`);
        unsupported.push(`${entry.method} → ${field.name}: ${reason}`);
      }
    }
  }
  if (unsupported.length) throw new Error('Не поддерживаются обязательные поля API: ' + unsupported.join('; ') + '.');
  const names = new Set([...(create?.inputFields ?? []), ...(update?.inputFields ?? [])].map((field) => field.name));
  const candidates = [];
  for (const name of names) {
    if (name === 'id') continue;
    const a = create?.inputFields.find((field) => field.name === name);
    const b = update?.inputFields.find((field) => field.name === name);
    const sharedOptions = a && b ? inputOptions(a, b) : [];
    const entries = sharedOptions.length ? [{ create: a, update: b, options: sharedOptions }]
      : Object.entries({ create: a, update: b }).flatMap(([operation, schema]) => {
        if (!schema) return [];
        const options = inputOptions(schema, schema);
        return options.length ? [{ [operation]: schema, operation, options }] : [];
      });
    for (const entry of entries) {
      const schema = entry.create ?? entry.update;
      candidates.push({ ...entry, name, key: fieldKey({ name, operation: entry.operation }), schema,
        label: schema.label || name, createEnabled: Boolean(entry.create), updateEnabled: Boolean(entry.update) });
    }
  }
  const required = new Set(candidates.filter((field) => field.create?.required || field.update?.required).map((field) => field.key));
  if (!candidates.length) throw new Error('В выбранных методах нет полей, поддерживаемых формой: ' +
    Object.values(operations).filter(Boolean).map((entry) => entry.method).join(', ') + '.');
  return { candidates, required };
}

function setCheckboxValues(field, candidate) {
  delete field.checkedValue;
  delete field.uncheckedValue;
  if (field.input === 'checkbox') {
    field.checkedValue = candidate.schema.type === 'boolean' ? true : 1;
    field.uncheckedValue = candidate.schema.type === 'boolean' ? false : 0;
  }
}


module.exports = { urlError, INPUT_PRESENTATION, inputOptions, fieldKey, operationLabel, formCandidates, setCheckboxValues };
