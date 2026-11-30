export async function loadSwagger(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(
      `Не удалось загрузить Swagger: HTTP ${response.status}.`,
    );
  }

  const document = await response.json();

  if (!document.paths || !document.components?.schemas) {
    throw new Error(
      "В спецификации отсутствуют paths или components.schemas.",
    );
  }

  return document;
}

function resolveSchema(document, schema) {
  let current = schema;
  const visited = new Set();

  while (current?.$ref) {
    const reference = current.$ref;

    if (!reference.startsWith('#/')) {
      throw new Error(`Внешняя ссылка пока не поддерживается: ${reference}`);
    }

    if (visited.has(reference)) {
      throw new Error(`Обнаружена циклическая ссылка: ${reference}`);
    }

    visited.add(reference);

    const parts = reference
      .slice(2)
      .split('/')
      .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'));

    current = parts.reduce((value, key) => value?.[key], document);

    if (!current) {
      throw new Error(`Не найдена схема: ${reference}`);
    }
  }

  return current;
}

function getContentSchema(content) {
  return (
    content?.['application/json']?.schema ??
    content?.['*/*']?.schema ??
    Object.values(content ?? {})[0]?.schema
  );
}

export function getRegistryFields(document, method) {
  const operation = findRpcOperation(document, method);

  return registryFieldsFromOperation(document, operation, method);
}

function registryFieldsFromOperation(document, operation, method) {

  const response = resolveSchema(document, operation.responses?.['200']);

  const responseSchema = resolveSchema(
    document,
    getContentSchema(response?.content),
  );

  const resultSchema = resolveSchema(
    document,
    responseSchema?.properties?.result,
  );

  const contentSchema = resolveSchema(
    document,
    resultSchema?.properties?.content,
  );

  const rowSchema = resolveSchema(document, contentSchema?.items);

  if (!rowSchema?.properties) {
    throw new Error(
      `Не удалось найти поля записей в ответе ${method}: ожидался result.content[].`,
    );
  }

  return Object.entries(rowSchema.properties).map(([name, schema]) => {
    const fieldSchema = resolveSchema(document, schema);

    return {
      name,
      label: fieldSchema?.description || name,
      type: fieldSchema?.type || 'unknown',
      format: fieldSchema?.format || '',
    };
  });
}

function findRpcOperation(document, method) {
  const matches = Object.values(document.paths)
    .map((path) => path.post)
    .filter(Boolean)
    .filter((operation) => {
      const requestBody = resolveSchema(document, operation.requestBody);

      const requestSchema = resolveSchema(
        document,
        getContentSchema(requestBody?.content),
      );

      return requestSchema?.properties?.method?.example === method;
    });

  if (matches.length !== 1) {
    throw new Error(
      `Ожидался один метод ${method}, найдено: ${matches.length}.`,
    );
  }

  return matches[0];
}

export function validateRpcMethods(document, methods) {
  for (const method of Object.values(methods)) {
    findRpcOperation(document, method);
  }
}

export function getRequestFields(document, method) {
  const operation = findRpcOperation(document, method);

  return requestFieldsFromOperation(document, operation, method);
}

function requestFieldsFromOperation(document, operation, method) {

  const requestBody = resolveSchema(
    document,
    operation.requestBody,
  );

  const requestSchema = resolveSchema(
    document,
    getContentSchema(requestBody?.content),
  );

  const paramsSchema = resolveSchema(
    document,
    requestSchema?.properties?.params,
  );

  if (paramsSchema?.type !== 'array') {
    throw new Error(
      `Метод ${method}: ожидался массив params в описании запроса.`,
    );
  }

  const bodySchema = resolveSchema(
    document,
    paramsSchema.items,
  );

  if (!bodySchema?.properties) {
    throw new Error(
      `Метод ${method}: не найдены поля объекта внутри params.`,
    );
  }

  const requiredFields = new Set(bodySchema.required ?? []);

  return Object.entries(bodySchema.properties)
    .map(([name, schema]) => {
      const fieldSchema = resolveSchema(document, schema);

      return {
        name,
        label: fieldSchema?.description || name,
        type: fieldSchema?.type || 'unknown',
        format: fieldSchema?.format || '',
        required: requiredFields.has(name),
        readOnly: fieldSchema?.readOnly === true,
        enum: fieldSchema?.enum ?? null,
      };
    })
    .filter((field) => !field.readOnly);
}

export function describeSwagger(document) {
  const methods = [];
  const seen = new Set();
  for (const path of Object.values(document.paths)) {
    const operation = path.post;
    if (!operation) continue;
    const request = resolveSchema(document, operation.requestBody);
    const schema = resolveSchema(document, getContentSchema(request?.content));
    const method = schema?.properties?.method?.example;
    if (typeof method !== 'string' || !method.trim()) continue;
    if (seen.has(method)) throw new Error(`Метод ${method} неоднозначно описан в Swagger.`);
    seen.add(method);
    const entry = { method, summary: operation.summary ?? '', rowFields: null, inputFields: null, deleteResult: false };
    try { entry.rowFields = registryFieldsFromOperation(document, operation, method); }
    catch (error) { entry.rowError = error.message; }
    try { entry.inputFields = requestFieldsFromOperation(document, operation, method); }
    catch (error) { entry.inputError = error.message; }
    try {
      const response = resolveSchema(document, operation.responses?.['200']);
      const responseSchema = resolveSchema(document, getContentSchema(response?.content));
      const result = resolveSchema(document, responseSchema?.properties?.result);
      entry.deleteResult = Boolean(result?.properties?.naccepted);
    } catch { /* Несовместимый ответ не предлагается для удаления. */ }
    methods.push(entry);
  }
  return { methods: methods.sort((a, b) => a.method.localeCompare(b.method)) };
}
