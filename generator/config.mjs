export function validateConfig(config) {
  const errors = [];

  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('Описание реестра должно быть JSON-объектом.');
  }

  if (
    typeof config.name !== 'string' ||
    !/^[A-Z][A-Za-z0-9]*$/.test(config.name)
  ) {
    errors.push(
      'name: укажи имя латиницей с заглавной буквы, например DemoRegistry.',
    );
  }

  if (typeof config.title !== 'string' || !config.title.trim()) {
    errors.push('title: укажи название страницы.');
  }

  for (const key of ['routeName', 'parentRouteName']) {
    if (typeof config[key] !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(config[key])) {
      errors.push(`${key}: укажи имя константы маршрута, например REFS_NORMATIVE.`);
    }
  }

  if (config.routeName && config.routeName === config.parentRouteName) {
    errors.push('routeName и parentRouteName должны отличаться.');
  }

  if (
    typeof config.route !== 'string' ||
    !/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(config.route)
  ) {
    errors.push(
      'route: укажи адрес вида /refs/normative/demo-registry.',
    );
  }

  try {
    const url = new URL(config.swaggerUrl);

    if (!['http:', 'https:'].includes(url.protocol)) {
      errors.push('swaggerUrl: поддерживаются только HTTP и HTTPS.');
    }
  } catch {
    errors.push('swaggerUrl: укажи полный адрес JSON-спецификации.');
  }

  const methods = config.methods;

  if (!methods || typeof methods !== 'object' || Array.isArray(methods)) {
    errors.push('methods: укажи объект с методами API.');
  } else {
    for (const key of ['get', 'create', 'update', 'delete']) {
      if (key !== 'get' && methods[key] === undefined) continue;
      if (typeof methods[key] !== 'string' || !methods[key].trim()) {
        errors.push(`methods.${key}: укажи название метода API.`);
      }
    }
  }

  if (!Array.isArray(config.columns) || config.columns.length === 0) {
    errors.push('columns: укажи хотя бы одну колонку.');
  } else {
    const usedFields = new Set();

    config.columns.forEach((column, index) => {
      const prefix = `columns[${index}]`;

      if (!column || typeof column !== 'object' || Array.isArray(column)) {
        errors.push(`${prefix}: описание колонки должно быть объектом.`);
        return;
      }

      if (typeof column.field !== 'string' || !column.field.trim()) {
        errors.push(`${prefix}.field: укажи название поля.`);
      } else if (usedFields.has(column.field)) {
        errors.push(`${prefix}.field: поле ${column.field} указано повторно.`);
      } else {
        usedFields.add(column.field);
      }

      if (
        column.headerName !== undefined &&
        (typeof column.headerName !== 'string' || !column.headerName.trim())
      ) {
        errors.push(`${prefix}.headerName: заголовок должен быть непустой строкой.`);
      }

      if (
        column.width !== undefined &&
        (!Number.isFinite(column.width) || column.width <= 0)
      ) {
        errors.push(`${prefix}.width: ширина должна быть положительным числом.`);
      }
    });
  }

  if (errors.length > 0) {
    throw new Error(
      `В описании реестра найдены ошибки:\n${errors
        .map((message) => `- ${message}`)
        .join('\n')}`,
    );
  }
}
