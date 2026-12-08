const { urlError, formCandidates, setCheckboxValues, fieldKey } = require('./api-schema.cjs');

const methodKeys = ['get', 'create', 'update', 'delete'];
const slug = (name) => name.replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
  .replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
const validRoute = (value) => typeof value === 'string' && /^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(value);

function validateSections(sections) {
  if (!Array.isArray(sections) || !sections.length || sections.some((section) => !section ||
    typeof section.title !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(section.routeName) || !validRoute(section.path))) {
    throw new Error('Не найдены корректные разделы справочников с RefsPage и массивом props.items.');
  }
  return sections;
}

function validateMetadata(metadata) {
  if (!metadata || !Array.isArray(metadata.methods) || !metadata.methods.length ||
    metadata.methods.some((entry) => !entry || typeof entry.method !== 'string' ||
      (entry.rowFields != null && !Array.isArray(entry.rowFields)) ||
      (entry.inputFields != null && !Array.isArray(entry.inputFields)))) {
    throw new Error('В Swagger не найдены корректные описания методов JSON-RPC проекта.');
  }
  return metadata;
}

function methodChoices(metadata, key, getMethod = '') {
  const prefix = getMethod.slice(0, getMethod.lastIndexOf('.') + 1);
  const suffix = { create: 'post', update: 'put', delete: 'deleterecord' }[key];
  const filters = {
    get: (entry) => entry.rowFields?.some((field) => field.name === 'id'),
    create: (entry) => /\.post$/.test(entry.method) && (entry.inputFields?.length || entry.inputError),
    update: (entry) => /\.(put|patch)$/.test(entry.method) && (entry.inputFields?.some((field) => field.name === 'id') || entry.inputError),
    delete: (entry) => /\.(deleterecord|delete)$/.test(entry.method) && entry.deleteResult,
  };
  return (metadata?.methods ?? []).filter(filters[key]).sort((a, b) =>
    Number(b.method.startsWith(prefix)) - Number(a.method.startsWith(prefix)) ||
    Number(b.method === prefix + suffix) - Number(a.method === prefix + suffix));
}

function defaultMethods(metadata, get) {
  const methods = { get: get ?? methodChoices(metadata, 'get')[0]?.method ?? '' };
  const prefix = methods.get.slice(0, methods.get.lastIndexOf('.') + 1);
  for (const key of methodKeys.slice(1)) {
    methods[key] = methods.get ? methodChoices(metadata, key, methods.get)
      .find((entry) => entry.method.startsWith(prefix))?.method ?? '' : '';
  }
  return methods;
}

function fieldCandidates(metadata, methods) {
  const operation = (key) => metadata?.methods.find((entry) => entry.method === methods[key]);
  return formCandidates(operation('create'), operation('update'));
}

function defaultColumns(metadata, methods) {
  return (metadata?.methods.find((entry) => entry.method === methods.get)?.rowFields ?? []).map((field) => ({
    field: field.name, headerName: field.label || field.name, width: 200,
    enabled: field.name !== 'id' && ['string', 'integer', 'number', 'boolean'].includes(field.type),
  }));
}

function defaultFields(metadata, methods) {
  return fieldCandidates(metadata, methods).candidates.map((candidate) => {
    const field = { field: candidate.name, label: candidate.label, input: candidate.options[0], enabled: true,
      ...(candidate.operation ? { operation: candidate.operation } : {}) };
    setCheckboxValues(field, candidate);
    return field;
  });
}

// Rebuild the config from known schema fields; UI data is never accepted as a config verbatim.
function buildConfig(draft, sections, metadata, metadataUrl) {
  const errors = Object.create(null);
  const text = (value) => typeof value === 'string' ? value.trim() : '';
  const name = text(draft?.name);
  const title = text(draft?.title);
  const route = text(draft?.route);
  const swaggerUrl = text(draft?.swaggerUrl);
  if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) errors.name = 'Латиница с заглавной буквы, например MeasurementRegistry.';
  if (!title) errors.title = 'Введите название страницы.';
  if (!validRoute(route)) errors.route = 'Введите путь вида /refs/normative/measurement-registry.';
  const parent = sections.find((section) => section.routeName === draft?.parentRouteName);
  if (!parent) errors.parentRouteName = 'Выберите раздел меню.';
  if (urlError(swaggerUrl)) errors.swaggerUrl = urlError(swaggerUrl);
  else if (!metadata || metadataUrl !== swaggerUrl) errors.swaggerUrl = 'Загрузите Swagger по указанному адресу.';

  const methods = {};
  for (const key of methodKeys) {
    const value = draft?.methods?.[key];
    if (!value && key !== 'get') continue;
    if (typeof value !== 'string' || !methodChoices(metadata, key, draft?.methods?.get).some((entry) => entry.method === value)) {
      errors['methods.' + key] = 'Выберите совместимый метод API.';
    } else methods[key] = value;
  }

  const columns = [];
  const rowFields = metadata?.methods.find((entry) => entry.method === methods.get)?.rowFields ?? [];
  const usedColumns = new Set();
  for (const column of Array.isArray(draft?.columns) ? draft.columns : []) {
    if (!column?.enabled) continue;
    const key = 'column.' + column.field;
    if (!rowFields.some((field) => field.name === column.field) || usedColumns.has(column.field)) {
      errors.columns = 'Список колонок устарел. Выберите метод списка заново.';
      continue;
    }
    usedColumns.add(column.field);
    if (!text(column.headerName)) errors[key + '.headerName'] = 'Введите подпись.';
    if (!Number.isInteger(Number(column.width)) || Number(column.width) <= 0) errors[key + '.width'] = 'Положительное целое число.';
    columns.push({ field: column.field, headerName: text(column.headerName), width: Number(column.width) });
  }
  if (!columns.length) errors.columns = 'Выберите хотя бы одну колонку.';

  const fields = [];
  if (methods.create || methods.update) {
    try {
      const { candidates, required } = fieldCandidates(metadata, methods);
      const selected = (Array.isArray(draft?.fields) ? draft.fields : []).filter((field) => field?.enabled);
      const used = new Set();
      for (const item of selected) {
        const key = fieldKey(item);
        const candidate = candidates.find((field) => field.key === key);
        if (!candidate || used.has(key)) { errors.fields = 'Список полей устарел. Выберите методы записи заново.'; continue; }
        used.add(key);
        const errorKey = 'field.' + key;
        if (!text(item.label)) errors[errorKey + '.label'] = 'Введите подпись.';
        if (!candidate.options.includes(item.input)) errors[errorKey + '.input'] = 'Выберите совместимый способ ввода.';
        const field = { field: candidate.name, label: text(item.label), input: item.input,
          ...(candidate.operation ? { operation: candidate.operation } : {}) };
        setCheckboxValues(field, candidate);
        for (const [mode, property] of [['create', 'requiredOnCreate'], ['update', 'requiredOnUpdate']]) {
          if (candidate[mode] && typeof item[property] === 'boolean') field[property] = item[property];
        }
        fields.push(field);
      }
      const missing = candidates.filter((field) => required.has(field.key) && !used.has(field.key));
      if (missing.length) errors.fields = 'Выберите обязательные поля API: ' + missing.map((field) => field.name).join(', ') + '.';
      for (const mode of ['create', 'update']) {
        if (methods[mode] && !candidates.some((field) => used.has(field.key) && field[mode])) {
          errors.fields ??= 'Выберите хотя бы одно поле для каждой операции записи.';
        }
      }
    } catch (error) { errors.fields = error.message; }
  }

  const config = Object.keys(errors).length ? undefined : {
    name, title, route, routeName: parent.routeName + '_' + name.toUpperCase(), parentRouteName: parent.routeName,
    swaggerUrl, methods, columns, ...(methods.create || methods.update ? { form: { fields } } : {}),
  };
  return { config, errors };
}

module.exports = { slug, methodKeys, methodChoices, defaultMethods, defaultColumns, defaultFields,
  fieldCandidates, buildConfig, validateSections, validateMetadata };
