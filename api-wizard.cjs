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
};

function binaryEnum(field) {
  if (!Array.isArray(field.enum)) return false;
  const values = new Set(field.enum.map(Number));
  return values.size === 2 && values.has(0) && values.has(1) &&
    field.enum.every((value) => value === 0 || value === 1 || value === '0' || value === '1');
}

function inputOptions(create, update) {
  if (create.type === 'string' && update.type === 'string') return ['text'];
  if (create.type === 'boolean' && update.type === 'boolean') return ['checkbox'];
  if ([create, update].every((field) => ['number', 'integer'].includes(field.type))) {
    const hasBinaryEnum = [create, update].some(binaryEnum);
    const compatible = [create, update].every((field) => !field.enum || binaryEnum(field));
    return hasBinaryEnum && compatible ? ['checkbox', 'number'] : ['number'];
  }
  return [];
}

async function configureApi(vscode, loadMetadata) {
  const swaggerUrl = await vscode.window.showInputBox({
    title: '5. Ссылка на описание API (Swagger JSON)', prompt: 'Вставьте полный адрес JSON, например http://server/extension/v3/api-docs. Страница swagger-ui не подходит',
    placeHolder: 'http://server/extension/v3/api-docs', ignoreFocusOut: true, validateInput: urlError,
  });
  if (swaggerUrl === undefined) return;
  if (urlError(swaggerUrl)) throw new Error(urlError(swaggerUrl));
  const metadata = await loadMetadata(swaggerUrl);
  if (!metadata || !Array.isArray(metadata.methods) || !metadata.methods.length) {
    throw new Error('В Swagger не найдены методы JSON-RPC проекта.');
  }
  const operations = metadata.methods;
  if (operations.some((entry) => !entry || typeof entry.method !== 'string' ||
    (entry.rowFields != null && !Array.isArray(entry.rowFields)) ||
    (entry.inputFields != null && !Array.isArray(entry.inputFields)))) {
    throw new Error('CLI вернул некорректные описания методов Swagger.');
  }
  const pickMethod = async (title, candidates, expected, hint) => {
    if (!candidates.length) throw new Error(`Нет совместимых методов: ${title}.`);
    const sorted = [...candidates].sort((a, b) =>
      Number(b.method === expected) - Number(a.method === expected));
    return (await vscode.window.showQuickPick(sorted.map((operation) => ({
      label: operation.method, description: operation.method === expected ? 'Рекомендуется для выбранного справочника' : operation.summary, detail: operation.summary, operation,
    })), { title, placeHolder: hint, ignoreFocusOut: true }))?.operation;
  };
  const get = await pickMethod('6. API: загрузить строки таблицы', operations.filter((entry) =>
    entry.rowFields?.length && entry.rowFields.some((field) => field.name === 'id')), undefined, 'Выберите метод, возвращающий записи нужного справочника. Обычно заканчивается на .get');
  if (!get) return;
  const prefix = get.method.slice(0, get.method.lastIndexOf('.') + 1);
  const create = await pickMethod('7. API: добавить новую запись',
    operations.filter((entry) => /\.post$/.test(entry.method) && entry.inputFields?.length), prefix + 'post', 'Выберите метод создания записи того же справочника. Обычно .post');
  if (!create) return;
  const update = await pickMethod('8. API: сохранить изменения записи',
    operations.filter((entry) => /\.(put|patch)$/.test(entry.method) &&
      entry.inputFields?.some((field) => field.name === 'id')), prefix + 'put', 'Выберите метод сохранения отредактированной записи. Обычно .put или .patch');
  if (!update) return;
  const remove = await pickMethod('9. API: удалить запись',
    operations.filter((entry) => /\.(deleterecord|delete)$/.test(entry.method) && entry.deleteResult), prefix + 'deleterecord', 'Выберите метод удаления записи того же справочника. Обычно .deleterecord');
  if (!remove) return;

  const candidates = create.inputFields.flatMap((field) => {
    if (field.name === 'id') return [];
    const other = update.inputFields.find((item) => item.name === field.name);
    if (!other) return [];
    const options = inputOptions(field, other);
    return options.length ? [{ create: field, update: other, options }] : [];
  });
  const required = new Set([
    ...create.inputFields.filter((field) => field.required).map((field) => field.name),
    ...update.inputFields.filter((field) => field.required && field.name !== 'id').map((field) => field.name),
  ]);
  const unsupported = [...required].filter((name) => !candidates.some((field) => field.create.name === name));
  if (unsupported.length) {
    throw new Error('Обязательные поля API требуют ручной доработки формы: ' + unsupported.join(', ') + '.');
  }
  if (!candidates.length) throw new Error('Нет общих полей добавления и изменения, поддерживаемых формой.');
  const chosenColumns = await vscode.window.showQuickPick(get.rowFields.map((field) => ({
    label: field.label || field.name, description: field.name + ' · ' + field.type,
    picked: field.name !== 'id' && ['string', 'integer', 'number', 'boolean'].includes(field.type), field,
  })), { title: '10. Что показывать в таблице', placeHolder: 'Отметьте колонки, которые пользователь увидит в таблице, и нажмите Enter', canPickMany: true, ignoreFocusOut: true });
  if (chosenColumns === undefined) return;
  if (!chosenColumns.length) throw new Error('Выберите хотя бы одну колонку таблицы.');
  const chosenFields = await vscode.window.showQuickPick(candidates.map((candidate) => ({
    label: candidate.create.label || candidate.create.name, description: candidate.create.name,
    detail: required.has(candidate.create.name) ? 'Сервер требует это поле — оставьте выбранным' : 'Можно не включать в форму',
    picked: true, candidate,
  })), { title: '11. Что заполнять в форме', placeHolder: 'Отметьте поля, которые пользователь будет вводить при добавлении и редактировании', canPickMany: true, ignoreFocusOut: true });
  if (chosenFields === undefined) return;
  if (!chosenFields.length) throw new Error('Выберите хотя бы одно поле формы.');
  const missing = [...required].filter((name) => !chosenFields.some((item) => item.candidate.create.name === name));
  if (missing.length) throw new Error('Нельзя пропустить обязательные поля API: ' + missing.join(', ') + '.');
  const columns = chosenColumns.map(({ field }) => ({ field: field.name, headerName: field.label || field.name, width: 200 }));
  const fields = chosenFields.map(({ candidate }) => {
    const field = { field: candidate.create.name, input: candidate.options[0], label: candidate.create.label || candidate.create.name };
    if (field.input === 'checkbox') {
      const boolean = candidate.create.type === 'boolean';
      field.checkedValue = boolean ? true : 1;
      field.uncheckedValue = boolean ? false : 0;
    }
    return { field, candidate };
  });
  const requiredPick = async (title, schemaRequired, current) => vscode.window.showQuickPick([
    { label: 'Как задано в API', description: schemaRequired ? 'По Swagger: заполнение обязательно' : 'По Swagger: можно оставить пустым', value: undefined },
    { label: 'Пользователь должен заполнить поле', value: true }, { label: 'Пользователь может оставить поле пустым', value: false },
  ], { title, placeHolder: current === undefined ? 'Сейчас: по описанию API' : current ? 'Сейчас: обязательно' : 'Сейчас: необязательно', ignoreFocusOut: true });
  while (true) {
    const action = await vscode.window.showQuickPick([
      { label: 'Готово — сохранить настройки', description: 'Перейти к выбору JSON-файла', action: 'finish' },
      ...columns.map((column) => ({ label: 'Таблица: ' + column.headerName, description: column.field + ' · ' + column.width + ' px', column })),
      ...fields.map((item) => ({ label: 'Форма ввода: ' + item.field.label, description: item.field.field + ' · ' + INPUT_PRESENTATION[item.field.input].label, item })),
    ], { title: '12. Подписи и поведение полей', placeHolder: 'Выберите колонку или поле для изменения. Если всё подходит — «Готово»', ignoreFocusOut: true });
    if (!action) return;
    if (action.action === 'finish') break;
    const target = action.column ?? action.item.field;
    const labelKey = action.column ? 'headerName' : 'label';
    const label = await vscode.window.showInputBox({ title: (action.column ? 'Подпись колонки: ' : 'Подпись поля: ') + target.field, value: target[labelKey],
      prompt: action.column ? 'Текст заголовка в таблице. Например: Наименование.' : 'Текст рядом с полем ввода. Например: Наименование.',
      ignoreFocusOut: true, validateInput: (value) => value.trim() ? undefined : 'Введите подпись.' });
    if (label === undefined) return;
    if (!label.trim()) throw new Error('Подпись не может быть пустой.');
    target[labelKey] = label.trim();
    if (action.column) {
      const width = await vscode.window.showInputBox({ title: 'Ширина колонки «' + target.headerName + '» в пикселях', value: String(target.width),
        prompt: 'Начальная ширина в таблице. Например: 200.',
        ignoreFocusOut: true, validateInput: (value) => Number.isInteger(Number(value)) && Number(value) > 0 ? undefined : 'Введите положительное целое число.' });
      if (width === undefined) return;
      if (!Number.isInteger(Number(width)) || Number(width) <= 0) throw new Error('Ширина должна быть положительным целым числом.');
      target.width = Number(width);
    } else {
      const candidate = action.item.candidate;
      const input = await vscode.window.showQuickPick(candidate.options.map((value) => ({ ...INPUT_PRESENTATION[value], value })),
        { title: 'Как вводить «' + target.label + '»', placeHolder: 'Сейчас: ' + INPUT_PRESENTATION[target.input].label, ignoreFocusOut: true });
      if (!input) return;
      target.input = input.value;
      delete target.checkedValue;
      delete target.uncheckedValue;
      if (target.input === 'checkbox') {
        target.checkedValue = candidate.create.type === 'boolean' ? true : 1;
        target.uncheckedValue = candidate.create.type === 'boolean' ? false : 0;
      }
      for (const [key, schema] of [['requiredOnCreate', candidate.create], ['requiredOnUpdate', candidate.update]]) {
        const selected = await requiredPick('Нужно ли заполнять поле при ' + (key === 'requiredOnCreate' ? 'добавлении' : 'изменении') + ': ' + target.label, schema.required, target[key]);
        if (!selected) return;
        if (selected.value === undefined) delete target[key];
        else target[key] = selected.value;
      }
    }
  }
  return { swaggerUrl, methods: { get: get.method, create: create.method, update: update.method, delete: remove.method },
    columns, form: { fields: fields.map((item) => item.field) } };
}

module.exports = { configureApi, inputOptions, urlError };
