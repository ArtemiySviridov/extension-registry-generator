const { urlError, INPUT_PRESENTATION, inputOptions, fieldKey, operationLabel, formCandidates, setCheckboxValues } = require('./api-schema.cjs');
const { inputStep, pickStep, runSteps, WizardAction } = require('./wizard-ui.cjs');

function createApiSteps(vscode, loadMetadata, state) {
  const answers = state.answers;
  const drafts = state.drafts;
  const nav = (step) => ({ step, totalSteps: 13 });
  const operation = (key) => state.metadata.methods.find((item) => item.method === answers.methods[key]);
  const resetFields = () => {
    answers.fields = undefined;
    delete drafts.fields;
  };
  const resetMethods = () => {
    answers.methods = {};
    answers.columns = undefined;
    resetFields();
    delete drafts.columns;
    for (const key of ['get', 'create', 'update', 'delete']) delete drafts['method.' + key];
  };

  const askSwagger = async () => {
    const swaggerUrl = await inputStep(vscode, {
      ...nav(5), title: '5. Ссылка на описание API (Swagger JSON)',
      prompt: 'Вставьте полный адрес JSON. Страница swagger-ui не подходит.',
      placeHolder: 'http://server/extension/v3/api-docs',
      value: drafts.swaggerUrl ?? answers.swaggerUrl,
      validateInput: urlError, onChange: (value) => { drafts.swaggerUrl = value; },
    });
    if (state.metadataUrl !== swaggerUrl) {
      let metadata;
      try {
        metadata = await loadMetadata(swaggerUrl);
        if (!metadata || !Array.isArray(metadata.methods) || !metadata.methods.length) {
          throw new Error('В Swagger не найдены методы JSON-RPC проекта.');
        }
        if (metadata.methods.some((entry) => !entry || typeof entry.method !== 'string' ||
          (entry.rowFields != null && !Array.isArray(entry.rowFields)) ||
          (entry.inputFields != null && !Array.isArray(entry.inputFields)))) {
          throw new Error('CLI вернул некорректные описания методов Swagger.');
        }
      } catch (error) {
        if (error.name === 'CancelledError') throw error;
        await vscode.window.showErrorMessage('Не удалось прочитать API: ' + error.message);
        return 'repeat';
      }
      resetMethods();
      state.metadata = metadata;
      state.metadataUrl = swaggerUrl;
    }
    answers.swaggerUrl = swaggerUrl;
  };

  const methodStep = (key, step, title, filter, suffix, hint) => async () => {
    const prefix = answers.methods.get?.slice(0, answers.methods.get.lastIndexOf('.') + 1);
    const expected = suffix && prefix ? prefix + suffix : undefined;
    const candidates = state.metadata.methods.filter(filter).sort((a, b) =>
      Number(b.method.startsWith(prefix)) - Number(a.method.startsWith(prefix)) ||
      Number(b.method === expected) - Number(a.method === expected));
    const items = candidates.map((item) => ({
      label: item.method, description: item.method === expected ? 'Рекомендуется для выбранного справочника' : item.summary,
      detail: item.summary, operation: item,
    }));
    if (key !== 'get') {
      const skip = { label: 'Не использовать', description: {
        create: 'Без добавления записей', update: 'Без редактирования записей', delete: 'Без удаления записей',
      }[key] };
      if (candidates.some((item) => item.method.startsWith(prefix))) items.push(skip);
      else items.unshift(skip);
    }
    const previous = drafts['method.' + key] !== undefined ? drafts['method.' + key] : answers.methods[key];
    const selected = await pickStep(vscode, items, {
      ...nav(step), title,
      placeHolder: items.length ? hint : 'Нет совместимых методов. Нажмите «Назад» и проверьте API.',
      activeItem: previous !== undefined ? items.find((item) => (item.operation?.method ?? null) === previous) : items[0],
      onSelection: ([item]) => { if (item) drafts['method.' + key] = item.operation?.method ?? null; },
      validateSelection: (item) => {
        if (item.operation?.inputError && ['create', 'update'].includes(key)) return item.operation.inputError;
        if (key !== 'update') return;
        try { formCandidates(operation('create'), item.operation); }
        catch (error) { return error.message; }
      },
    });
    const method = selected.operation?.method;
    if (answers.methods[key] !== method) {
      if (key === 'get') {
        // A different list may describe an entirely different registry.
        resetMethods();
      } else if (key === 'create' || key === 'update') {
        resetFields();
      }
      if (method) answers.methods[key] = method;
      else delete answers.methods[key];
    }
  };

  const askColumns = async () => {
    const previous = new Map((answers.columns ?? []).map((column) => [column.field, column]));
    const selectedNames = drafts.columns ?? answers.columns?.map((column) => column.field);
    const items = operation('get').rowFields.map((field) => ({
      label: field.label || field.name, description: field.name + ' (' + field.type + ')', field,
      picked: selectedNames !== undefined ? selectedNames.includes(field.name)
        : field.name !== 'id' && ['string', 'integer', 'number', 'boolean'].includes(field.type),
    }));
    const selected = await pickStep(vscode, items, {
      ...nav(10), title: '10. Что показывать в таблице', canPickMany: true,
      placeHolder: 'Отметьте колонки таблицы и нажмите Enter',
      onSelection: (items) => { drafts.columns = items.map((item) => item.field.name); },
      validateSelection: (items) => items.length ? undefined : 'Выберите хотя бы одну колонку таблицы.',
    });
    answers.columns = selected.map(({ field }) => previous.get(field.name) ?? {
      field: field.name, headerName: field.label || field.name, width: 200,
    });
  };

  const askFields = async () => {
    if (!answers.methods.create && !answers.methods.update) {
      resetFields();
      return 'skip';
    }
    const { candidates, required } = formCandidates(operation('create'), operation('update'));
    const previous = new Map((answers.fields ?? []).map((field) => [fieldKey(field), field]));
    const selectedNames = drafts.fields ?? answers.fields?.map(fieldKey);
    const items = candidates.map((candidate) => ({
      label: candidate.label, description: candidate.name + ', ' + (candidate.operation
        ? 'Только ' + operationLabel(candidate.operation) : 'Добавление и изменение'), candidate,
      detail: required.has(candidate.key) ? 'Сервер требует это поле — оставьте выбранным' : 'Можно не включать в форму',
      picked: selectedNames === undefined || selectedNames.includes(candidate.key),
    }));
    const selected = await pickStep(vscode, items, {
      ...nav(11), title: '11. Что заполнять в форме', canPickMany: true,
      placeHolder: 'Отметьте поля добавления и редактирования',
      onSelection: (items) => { drafts.fields = items.map((item) => item.candidate.key); },
      validateSelection: (items) => {
        if (!items.length) return 'Выберите хотя бы одно поле формы.';
        const missing = candidates.filter((field) => required.has(field.key) && !items.some((item) => item.candidate.key === field.key));
        if (missing.length) return 'Нельзя пропустить обязательные поля API: ' + missing.map((field) =>
          field.name + (field.operation ? ' (' + operationLabel(field.operation) + ')' : '')).join(', ') + '.';
        for (const mode of ['create', 'update']) {
          if (answers.methods[mode] && !items.some((item) => item.candidate[mode])) return 'Выберите хотя бы одно поле: ' + operationLabel(mode) + '.';
        }
      },
    });
    answers.fields = selected.map(({ candidate }) => {
      if (previous.has(candidate.key)) return previous.get(candidate.key);
      const field = { field: candidate.name, input: candidate.options[0], label: candidate.label,
        ...(candidate.operation ? { operation: candidate.operation } : {}) };
      setCheckboxValues(field, candidate);
      return field;
    });
  };

  const configurePresentation = async () => {
    while (true) {
      const { candidates } = formCandidates(operation('create'), operation('update'));
      const action = await pickStep(vscode, [
        { label: 'Готово — сохранить настройки', description: 'Перейти к выбору JSON-файла', action: 'finish' },
        ...answers.columns.map((column) => ({ label: 'Таблица: ' + column.headerName, description: column.field + ', ' + column.width + ' px', column })),
        ...(answers.fields ?? []).map((field) => ({ label: 'Форма ввода: ' + field.label,
          description: field.field + ', ' + INPUT_PRESENTATION[field.input].label + (field.operation ? ', ' + operationLabel(field.operation) : ''),
          item: { field, candidate: candidates.find((candidate) => candidate.key === fieldKey(field)) } })),
      ], { ...nav(12), title: '12. Подписи и поведение полей',
        placeHolder: answers.methods.create || answers.methods.update
          ? 'Выберите настройку или «Готово». «Назад» — к выбору полей.'
          : 'Выберите настройку или «Готово». «Назад» — к выбору колонок.' });
      if (action.action === 'finish') return;
      await editPresentation(vscode, action);
    }
  };

  return [
    askSwagger,
    methodStep('get', 6, '6. API: загрузить строки таблицы', (entry) =>
      entry.rowFields?.some((field) => field.name === 'id'), undefined, 'Выберите метод списка нужного справочника'),
    methodStep('create', 7, '7. API: добавить новую запись', (entry) =>
      /\.post$/.test(entry.method) && (entry.inputFields?.length || entry.inputError), 'post', 'Выберите метод создания записи'),
    methodStep('update', 8, '8. API: сохранить изменения записи', (entry) =>
      /\.(put|patch)$/.test(entry.method) && (entry.inputFields?.some((field) => field.name === 'id') || entry.inputError), 'put', 'Выберите метод сохранения записи'),
    methodStep('delete', 9, '9. API: удалить запись', (entry) =>
      /\.(deleterecord|delete)$/.test(entry.method) && entry.deleteResult, 'deleterecord', 'Выберите метод удаления записи'),
    askColumns, askFields, configurePresentation,
  ];
}

async function editPresentation(vscode, action) {
  const original = action.column ?? action.item.field;
  const editing = { ...original };
  const labelKey = action.column ? 'headerName' : 'label';
  const drafts = {};
  const input = async (key, title, validateInput, prompt) => {
    const value = await inputStep(vscode, {
      title, prompt, value: drafts[key] ?? String(editing[key]), validateInput,
      onChange: (value) => { drafts[key] = value; },
    });
    editing[key] = key === 'width' ? Number(value) : value.trim();
  };
  const steps = [() => input(labelKey, (action.column ? 'Подпись колонки: ' : 'Подпись поля: ') + editing.field,
    (value) => value.trim() ? undefined : 'Введите подпись.', 'Текст, который увидит пользователь')];
  if (action.column) {
    steps.push(() => input('width', 'Ширина колонки «' + editing.headerName + '» в пикселях',
      (value) => Number.isInteger(Number(value)) && Number(value) > 0 ? undefined : 'Введите положительное целое число.', 'Например: 200'));
  } else {
    const candidate = action.item.candidate;
    steps.push(async () => {
      const items = candidate.options.map((value) => ({ ...INPUT_PRESENTATION[value], value }));
      const selected = await pickStep(vscode, items, {
        title: 'Как вводить «' + editing.label + '»', activeItem: items.find((item) => item.value === editing.input),
      });
      if (editing.input !== selected.value) {
        editing.input = selected.value;
        setCheckboxValues(editing, candidate);
      }
    });
    for (const [key, schema] of [['requiredOnCreate', candidate.create], ['requiredOnUpdate', candidate.update]]) {
      if (key === 'requiredOnCreate' ? !candidate.createEnabled : !candidate.updateEnabled) continue;
      steps.push(async () => {
        const items = [
          { label: 'Как задано в API', description: schema.required ? 'По Swagger: заполнение обязательно' : 'По Swagger: можно оставить пустым', value: undefined },
          { label: 'Пользователь должен заполнить поле', value: true },
          { label: 'Пользователь может оставить поле пустым', value: false },
        ];
        const selected = await pickStep(vscode, items, {
          title: 'Нужно ли заполнять поле при ' + (key === 'requiredOnCreate' ? 'добавлении' : 'изменении') + ': ' + editing.label,
          activeItem: items.find((item) => item.value === editing[key]),
        });
        if (selected.value === undefined) delete editing[key];
        else editing[key] = selected.value;
      });
    }
  }
  if (await runSteps(steps, { backAtStart: true })) {
    // Commit the entire edit only after its last question has been accepted.
    for (const key of Object.keys(original)) delete original[key];
    Object.assign(original, editing);
  }
}

function apiConfig(answers) {
  return { swaggerUrl: answers.swaggerUrl, methods: { ...answers.methods },
    columns: answers.columns,
    ...(answers.methods.create || answers.methods.update ? { form: { fields: answers.fields } } : {}) };
}

// Standalone entry point also used by API-specific tests.
async function configureApi(vscode, loadMetadata) {
  const state = { answers: { swaggerUrl: '', methods: {} }, drafts: {} };
  try {
    await runSteps(createApiSteps(vscode, loadMetadata, state));
    return apiConfig(state.answers);
  } catch (error) {
    if (error instanceof WizardAction && error.action === 'cancel') return;
    throw error;
  }
}

module.exports = { createApiSteps, configureApi, apiConfig, inputOptions, urlError };
