import { slug, methodKeys, methodChoices, defaultMethods, defaultColumns, defaultFields, fieldCandidates, buildConfig } from '../registry-form-model.cjs';
import { fieldKey, INPUT_PRESENTATION } from '../api-schema.cjs';

(() => {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById('app');
  const saved = vscode.getState();
  let draft = saved?.draft;
  let metadataRevision = saved?.metadataRevision ?? 0;
  let sections = [];
  let metadata;
  let metadataUrl;
  let busy = false;
  let errors = {};
  let status = '';
  const escape = (value) =>
    String(value ?? '').replace(
      /[&<>"']/g,
      (char) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[char],
    );
  const persist = () => vscode.setState({ draft, metadataRevision });
  const selected = (value, actual) => (value === actual ? ' selected' : '');
  const errorSlot = (key) => `
    <span
      class="error"
      id="feedback-${escape(encodeURIComponent(key))}"
      data-error-for="${escape(key)}"
    ></span>
  `;
  const fresh = () => Boolean(metadata && draft.swaggerUrl.trim() === metadataUrl);
  const input = (key, title, placeholder, hint = '') => `
    <label
      class="control"
      for="${key}"
    >
      <span>${title}</span>
      <input
        id="${key}"
        data-key="${key}"
        value="${escape(draft[key])}"
        placeholder="${placeholder}"
        aria-describedby="${key}-feedback"
        autocomplete="off"
      />
      <span id="${key}-feedback">
        ${errorSlot(key)}${hint
          ? `
              <small>${hint}</small>
            `
          : ''}
      </span>
    </label>
  `;

  function suggestRoute() {
    if (draft.routeAuto !== false) {
      const parent = sections.find((section) => section.routeName === draft.parentRouteName);
      draft.route = (parent?.path ?? '') + '/' + slug(draft.name.trim());
      const element = document.getElementById('route');
      if (element) element.value = draft.route;
    }
  }

  function resetFields() {
    try {
      draft.fields = defaultFields(metadata, draft.methods);
    } catch {
      draft.fields = [];
    }
  }

  function render() {
    const activeId = document.activeElement?.id;
    const hasForm = Boolean(draft.methods.create || draft.methods.update);
    let candidates = [];
    let schemaError = '';
    try {
      candidates = fieldCandidates(metadata, draft.methods).candidates;
    } catch (error) {
      schemaError = error.message;
    }
    app.innerHTML = `
      <header>
        <h1>Форма создания регистра</h1>
      </header>
      <form
        id="registry-form"
        novalidate
      >
        <fieldset id="editable">
          <legend class="sr-only">Настройки реестра</legend>
          <section aria-labelledby="basic-heading">
            <h2 id="basic-heading">Основные настройки</h2>
            <div class="grid">
              ${input(
                'name',
                'Имя компонента',
                'MeasurementRegistry',
                'Латиницей, с заглавной буквы. Используется в именах файлов.',
              )}
              ${input(
                'title',
                'Название страницы',
                'Средства измерений',
                'Название в интерфейсе приложения и меню.',
              )}
              <label
                class="control"
                for="parentRouteName"
              >
                <span>Раздел меню</span>
                <select
                  id="parentRouteName"
                  data-key="parentRouteName"
                  aria-describedby="parent-feedback"
                >
                  ${sections
                    .map(
                      (section) => `
                        <option
                          value="${escape(section.routeName)}"
                          ${selected(section.routeName, draft.parentRouteName)}
                        >
                          ${escape(section.title)} (${escape(section.path)})
                        </option>
                      `,
                    )
                    .join('')}
                </select>
                <span id="parent-feedback">${errorSlot('parentRouteName')}</span>
              </label>
              ${input(
                'route',
                'Адрес страницы',
                '/refs/normative/measurement-registry',
                'Путь внутри приложения, без домена, # и завершающего /.',
              )}
            </div>
          </section>
          <section aria-labelledby="api-heading">
            <h2 id="api-heading">Подключение API</h2>
            <div class="api-source">
              ${input(
                'swaggerUrl',
                'Swagger JSON',
                'http://server/extension/v3/api-docs',
                'Ссылка на JSON-описание API, а не на страницу swagger-ui.',
              )}
              <button
                type="button"
                id="load"
              >
                Загрузить Swagger
              </button>
            </div>
            <p
              id="api-note"
              class="muted"
            ></p>
            <fieldset id="methods">
              <legend>Методы справочника</legend>
              <div class="grid">
                ${methodKeys
                  .map((key) => {
                    const label = {
                      get: 'Загрузка списка',
                      create: 'Добавление',
                      update: 'Изменение',
                      delete: 'Удаление',
                    }[key];
                    const choices = methodChoices(metadata, key, draft.methods.get);
                    const prefix = draft.methods.get?.slice(
                      0,
                      draft.methods.get.lastIndexOf('.') + 1,
                    );
                    return `
                      <label
                        class="control"
                        for="method-${key}"
                      >
                        <span>${label}${key === 'get' ? ' (обязательно)' : ''}</span>
                        <select
                          id="method-${key}"
                          data-method="${key}"
                          aria-describedby="method-${key}-feedback"
                        >
                          <option value="">
                            ${key === 'get' ? 'Выберите метод списка' : 'Не использовать'}
                          </option>
                          ${choices
                            .map(
                              (entry) => `
                                <option
                                  value="${escape(entry.method)}"
                                  ${selected(entry.method, draft.methods[key])}
                                >
                                  ${escape(entry.method)}${key !== 'get' &&
                                  prefix &&
                                  entry.method.startsWith(prefix)
                                    ? ' (рекомендуется)'
                                    : ''}${entry.summary ? ' — ' + escape(entry.summary) : ''}
                                </option>
                              `,
                            )
                            .join('')}
                        </select>
                        <span id="method-${key}-feedback">${errorSlot('methods.' + key)}</span>
                      </label>
                    `;
                  })
                  .join('')}
              </div>
            </fieldset>
          </section>
          <section aria-labelledby="columns-heading">
            <h2 id="columns-heading">
              Колонки таблицы
              <span class="count">${draft.columns.filter((column) => column.enabled).length}</span>
            </h2>
            <p class="muted">Отметьте нужные поля и настройте их отображение.</p>
            ${errorSlot('columns')}
            <fieldset id="columns">
              <legend class="sr-only">Настройка колонок</legend>
              ${draft.columns.length
                ? `
                    <div class="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th scope="col">Показывать</th>
                            <th scope="col">Поле API</th>
                            <th scope="col">Подпись</th>
                            <th scope="col">Ширина, px</th>
                          </tr>
                        </thead>
                        <tbody>
                          ${draft.columns
                            .map(
                              (column, index) => `
                                <tr>
                                  <td>
                                    <input
                                      id="column-${index}-enabled"
                                      type="checkbox"
                                      data-group="columns"
                                      data-index="${index}"
                                      data-property="enabled"
                                      ${column.enabled ? 'checked' : ''}
                                      aria-label="Показывать ${escape(column.field)}"
                                    />
                                  </td>
                                  <td><code>${escape(column.field)}</code></td>
                                  <td>
                                    <input
                                      id="column-${index}-headerName"
                                      data-group="columns"
                                      data-index="${index}"
                                      data-property="headerName"
                                      value="${escape(column.headerName)}"
                                      ${column.enabled ? '' : 'disabled'}
                                      aria-label="Подпись ${escape(column.field)}"
                                    />
                                    ${errorSlot('column.' + column.field + '.headerName')}
                                  </td>
                                  <td>
                                    <input
                                      id="column-${index}-width"
                                      class="width-input"
                                      type="number"
                                      min="1"
                                      step="1"
                                      data-group="columns"
                                      data-index="${index}"
                                      data-property="width"
                                      value="${escape(column.width)}"
                                      ${column.enabled ? '' : 'disabled'}
                                      aria-label="Ширина ${escape(column.field)}"
                                    />
                                    ${errorSlot('column.' + column.field + '.width')}
                                  </td>
                                </tr>
                              `,
                            )
                            .join('')}
                        </tbody>
                      </table>
                    </div>
                  `
                : '<p class="empty">Колонки появятся после выбора метода списка.</p>'}
            </fieldset>
          </section>
          <section aria-labelledby="fields-heading">
            <h2 id="fields-heading">Поля формы</h2>
            <p class="muted">
              ${hasForm
                ? 'Настройте ввод при добавлении и изменении записей. Обязательные поля API должны оставаться выбранными.'
                : 'Для просмотра и удаления записей форма ввода не требуется.'}
            </p>
            ${schemaError
              ? `
                  <p class="error">${escape(schemaError)}</p>
                `
              : ''}${errorSlot('fields')}
            <fieldset id="fields">
              <legend class="sr-only">Настройка полей ввода</legend>
              ${hasForm && draft.fields.length
                ? `
                    <div class="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th scope="col">Включить</th>
                            <th scope="col">Поле / операция</th>
                            <th scope="col">Подпись</th>
                            <th scope="col">Способ ввода</th>
                            <th scope="col">При добавлении</th>
                            <th scope="col">При изменении</th>
                          </tr>
                        </thead>
                        <tbody>
                          ${draft.fields
                            .map((field, index) => {
                              const candidate = candidates.find(
                                (item) => item.key === fieldKey(field),
                              );
                              if (!candidate) return '';
                              const required =
                                candidate.create?.required || candidate.update?.required;
                              const key = 'field.' + fieldKey(field);
                              const requirement = (mode, property) =>
                                !candidate[mode]
                                  ? '<span class="muted">—</span>'
                                  : `
                                      <select
                                        id="field-${index}-${property}"
                                        data-group="fields"
                                        data-index="${index}"
                                        data-property="${property}"
                                        ${field.enabled ? '' : 'disabled'}
                                        aria-label="Обязательность ${escape(
                                          field.field,
                                        )} при ${mode === 'create' ? 'добавлении' : 'изменении'}"
                                      >
                                        <option
                                          value="api"
                                          ${selected(undefined, field[property])}
                                        >
                                          По API:
                                          ${candidate[mode].required
                                            ? 'обязательно'
                                            : 'необязательно'}
                                        </option>
                                        <option
                                          value="true"
                                          ${selected(true, field[property])}
                                        >
                                          Обязательно
                                        </option>
                                        <option
                                          value="false"
                                          ${selected(false, field[property])}
                                        >
                                          Необязательно
                                        </option>
                                      </select>
                                    `;
                              return `
                                <tr>
                                  <td>
                                    <input
                                      id="field-${index}-enabled"
                                      type="checkbox"
                                      data-group="fields"
                                      data-index="${index}"
                                      data-property="enabled"
                                      ${field.enabled ? 'checked' : ''}
                                      ${required ? 'disabled' : ''}
                                      aria-label="Включить ${escape(field.field)}"
                                    />
                                    ${required ? '<small>Требует API</small>' : ''}
                                  </td>
                                  <td>
                                    <code>${escape(field.field)}</code>
                                    <small>
                                      ${candidate.createEnabled && candidate.updateEnabled
                                        ? 'Добавление и изменение'
                                        : candidate.createEnabled
                                          ? 'Только добавление'
                                          : 'Только изменение'}
                                    </small>
                                  </td>
                                  <td>
                                    <input
                                      id="field-${index}-label"
                                      data-group="fields"
                                      data-index="${index}"
                                      data-property="label"
                                      value="${escape(field.label)}"
                                      ${field.enabled ? '' : 'disabled'}
                                      aria-label="Подпись ${escape(field.field)}"
                                    />
                                    ${errorSlot(key + '.label')}
                                  </td>
                                  <td>
                                    <select
                                      id="field-${index}-input"
                                      data-group="fields"
                                      data-index="${index}"
                                      data-property="input"
                                      ${field.enabled ? '' : 'disabled'}
                                      aria-label="Способ ввода ${escape(field.field)}"
                                    >
                                      ${candidate.options
                                        .map(
                                          (option) => `
                                            <option
                                              value="${option}"
                                              ${selected(option, field.input)}
                                            >
                                              ${INPUT_PRESENTATION[option].label}
                                            </option>
                                          `,
                                        )
                                        .join('')}
                                    </select>
                                    ${errorSlot(key + '.input')}
                                  </td>
                                  <td>${requirement('create', 'requiredOnCreate')}</td>
                                  <td>${requirement('update', 'requiredOnUpdate')}</td>
                                </tr>
                              `;
                            })
                            .join('')}
                        </tbody>
                      </table>
                    </div>
                  `
                : ''}
            </fieldset>
          </section>
        </fieldset>
        <footer>
          <div class="actions">
            <button
              id="generate"
              class="primary"
              type="button"
            >
              Создать реестр
            </button>
          </div>
          <p class="muted">
            После проверки откроется план файлов. Подтвердите создание или отмените его и вернитесь
            к форме.
          </p>
          <div
            id="general-error"
            class="error"
            role="alert"
          ></div>
          <p
            id="status"
            role="status"
            aria-live="polite"
          ></p>
        </footer>
      </form>
    `;
    feedback();
    availability();
    if (activeId) document.getElementById(activeId)?.focus();
  }

  function availability() {
    document.getElementById('editable').disabled = busy;
    document.getElementById('methods').disabled = !fresh();
    document.getElementById('columns').disabled = !fresh();
    document.getElementById('fields').disabled = !fresh();
    document.getElementById('generate').disabled = busy;
    document.getElementById('api-note').textContent = fresh()
      ? 'Swagger загружен. Смена метода списка сбросит методы записи, колонки и поля формы.'
      : metadata
        ? 'Адрес изменился. Загрузите Swagger, чтобы обновить методы и поля.'
        : 'Загрузите Swagger, чтобы выбрать методы и поля.';
    app.setAttribute('aria-busy', String(busy));
  }

  function feedback() {
    for (const element of app.querySelectorAll('[data-error-for]'))
      element.textContent = errors[element.dataset.errorFor] ?? '';
    document.getElementById('general-error').textContent = errors.general ?? '';
    document.getElementById('status').textContent = status;
    for (const element of app.querySelectorAll('[data-key], [data-method], [data-property]')) {
      const data = element.dataset;
      const row = draft[data.group]?.[Number(data.index)];
      const key =
        data.key ??
        (data.method
          ? 'methods.' + data.method
          : data.group === 'columns'
            ? 'column.' + row?.field + '.' + data.property
            : 'field.' + (row ? fieldKey(row) : '') + '.' + data.property);
      element.setAttribute('aria-invalid', String(Boolean(errors[key])));
      const errorId = 'feedback-' + encodeURIComponent(key);
      if (document.getElementById(errorId)) element.setAttribute('aria-describedby', errorId);
    }
  }

  app.addEventListener('submit', (event) => event.preventDefault());
  app.addEventListener('input', (event) => {
    const element = event.target;
    if (busy) return;
    if (element.dataset.key) {
      const key = element.dataset.key;
      draft[key] = element.value;
      delete errors[key];
      if (key === 'route') draft.routeAuto = false;
      if (key === 'name' || key === 'parentRouteName') suggestRoute();
      availability();
    } else if (
      element.tagName === 'INPUT' &&
      element.type !== 'checkbox' &&
      element.dataset.group
    ) {
      const { group, index, property } = element.dataset;
      const row = draft[group][Number(index)];
      row[property] = element.value;
      delete errors[
        group === 'columns'
          ? 'column.' + row.field + '.' + property
          : 'field.' + fieldKey(row) + '.' + property
      ];
    } else return;
    persist();
    feedback();
  });
  app.addEventListener('change', (event) => {
    const element = event.target;
    if (busy) return;
    if (element.dataset.method) {
      const key = element.dataset.method;
      draft.methods[key] = element.value;
      if (key === 'get') {
        draft.methods = defaultMethods(metadata, element.value);
        draft.columns = defaultColumns(metadata, draft.methods);
      }
      if (key !== 'delete') resetFields();
      errors = {};
    } else if (
      element.dataset.group &&
      (element.type === 'checkbox' || element.tagName === 'SELECT')
    ) {
      const property = element.dataset.property;
      const field = draft[element.dataset.group][Number(element.dataset.index)];
      if (property === 'enabled') field.enabled = element.checked;
      else if (property.startsWith('requiredOn')) {
        if (element.value === 'api') delete field[property];
        else field[property] = element.value === 'true';
      } else field[property] = element.value;
    } else return;
    persist();
    render();
  });
  app.addEventListener('click', (event) => {
    const action = event.target.closest('button')?.id;
    if (busy || !['load', 'generate'].includes(action)) return;
    errors = {};
    if (action !== 'load') {
      errors = buildConfig(draft, sections, metadata, metadataUrl).errors;
      if (Object.keys(errors).length) {
        status = 'Исправьте отмеченные поля.';
        feedback();
        app.querySelector('[aria-invalid="true"]')?.focus();
        return;
      }
    }
    busy = true;
    status = action === 'load' ? 'Загрузка Swagger…' : 'Проверка настроек…';
    availability();
    feedback();
    vscode.postMessage(
      action === 'load' ? { type: 'load', url: draft.swaggerUrl } : { type: action, draft },
    );
  });
  window.addEventListener('message', ({ data }) => {
    if (data.type === 'init') {
      sections = data.sections;
      projectName = data.projectName;
      metadata = data.metadata;
      metadataUrl = data.metadataUrl;
      busy = data.busy;
      status = data.status;
      errors = data.errors;
      draft ??= {
        name: '',
        title: '',
        parentRouteName: sections[0].routeName,
        route: '',
        routeAuto: true,
        swaggerUrl: data.defaults?.swaggerUrl ?? '',
        methods: {},
        columns: [],
        fields: [],
      };
      if (metadataRevision !== data.metadataRevision) {
        metadataRevision = data.metadataRevision;
        draft.methods = defaultMethods(metadata);
        draft.columns = defaultColumns(metadata, draft.methods);
        resetFields();
      }
      suggestRoute();
      persist();
      render();
    } else if (data.type === 'metadata') {
      metadata = data.metadata;
      metadataUrl = data.metadataUrl;
      metadataRevision = data.metadataRevision;
      draft.methods = defaultMethods(metadata);
      draft.columns = defaultColumns(metadata, draft.methods);
      resetFields();
      persist();
      render();
    } else if (data.type === 'status') {
      busy = data.busy;
      status = data.status;
      errors = data.errors;
      feedback();
      availability();
    }
  });
  vscode.postMessage({ type: 'ready' });
})();
