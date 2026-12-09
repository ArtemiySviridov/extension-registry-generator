import layoutTools from '../project-layout.cjs';
const { resolveLayout, moduleSpecifier } = layoutTools;

export function prepareForm(config, createFields, updateFields) {
  const fields = { create: [], update: [] };
  if (!config.methods.create && !config.methods.update) return fields;
  const configuredFields = config.form?.fields;

  if (!Array.isArray(configuredFields) || configuredFields.length === 0) {
    throw new Error('form.fields: укажи хотя бы одно поле формы.');
  }

  const usedFields = { create: new Set(), update: new Set() };

  configuredFields.forEach((item, index) => {
    const prefix = `form.fields[${index}]`;

    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`${prefix}: описание поля должно быть объектом.`);
    }

    if (typeof item.field !== 'string' || !item.field.trim()) {
      throw new Error(`${prefix}.field: укажи название поля.`);
    }

    if (item.field === 'id') {
      throw new Error(
        `${prefix}: id берётся из выбранной записи и не вводится в форме.`,
      );
    }

    if (!['text', 'number', 'checkbox', 'files'].includes(item.input)) {
      throw new Error(
        `${prefix}.input: поддерживаются text, number, checkbox и files.`,
      );
    }
    if (item.operation !== undefined && !['create', 'update'].includes(item.operation)) {
      throw new Error(`${prefix}.operation: укажи create или update.`);
    }

    if (
      item.label !== undefined &&
      (typeof item.label !== 'string' || !item.label.trim())
    ) {
      throw new Error(`${prefix}.label: подпись должна быть непустой строкой.`);
    }

    for (const key of ['required', 'requiredOnCreate', 'requiredOnUpdate']) {
      if (item[key] !== undefined && typeof item[key] !== 'boolean') {
        throw new Error(`${prefix}.${key}: укажи true или false.`);
      }
    }

    let matched = false;
    for (const [mode, schemaFields] of [['create', createFields], ['update', updateFields]]) {
      if (item.operation && item.operation !== mode) continue;
      if (!config.methods[mode]) {
        if (item.operation === mode) throw new Error(`${prefix}: операция ${mode} отключена.`);
        continue;
      }
      const schema = schemaFields.find((field) => field.name === item.field);
      if (!schema) {
        if (item.operation === mode) throw new Error(`Метод ${config.methods[mode]}: поле ${item.field} отсутствует в запросе.`);
        continue;
      }
      matched = true;
      const context = `Метод ${config.methods[mode]}, поле ${item.field}`;
      if (usedFields[mode].has(item.field)) throw new Error(`${context}: поле указано повторно.`);
      if (schema.schemaError) throw new Error(`${context}: ${schema.schemaError}`);
      if (item.input === 'text' && schema.type !== 'string') throw new Error(`${context}: text ожидает строковый тип, получен ${schema.type}.`);
      if (item.input === 'number' && !['integer', 'number'].includes(schema.type)) throw new Error(`${context}: number ожидает числовой тип, получен ${schema.type}.`);
      if (item.input === 'checkbox') validateCheckbox(item, [schema]);
      if (item.input === 'files' && (schema.type !== 'array' || !schema.fileArray)) throw new Error(`${context}: files ожидает массив объектов с именем файла и данными base64.`);
      usedFields[mode].add(item.field);
      const { operation, ...presentation } = item;
      fields[mode].push({
        ...presentation, label: item.label ?? schema.label,
        required: item[mode === 'create' ? 'requiredOnCreate' : 'requiredOnUpdate'] ?? item.required ?? schema.required,
        integerOnly: schema.type === 'integer',
        ...(item.input === 'files' ? { fileArray: schema.fileArray } : {}),
      });
    }
    if (!matched) throw new Error(`Поле ${item.field} отсутствует в выбранных запросах API.`);
  });

  if (config.methods.create) checkRequiredFields(createFields, usedFields.create, config.methods.create);
  if (config.methods.update) checkRequiredFields(updateFields, usedFields.update, config.methods.update, ['id']);

  return fields;
}

function validateCheckbox(item, schemas) {
  for (const key of ['checkedValue', 'uncheckedValue']) {
    const value = item[key];

    for (const schema of schemas) {
      const valid =
        (schema.type === 'boolean' && typeof value === 'boolean') ||
        (schema.type === 'string' && typeof value === 'string') ||
        (schema.type === 'integer' && Number.isInteger(value)) ||
        (schema.type === 'number' && Number.isFinite(value));

      if (!valid) {
        throw new Error(
          `Поле ${item.field}: ${key} должно соответствовать типу ${schema.type}.`,
        );
      }
    }
  }

  if (item.checkedValue === item.uncheckedValue) {
    throw new Error(
      `Поле ${item.field}: значения включённого и выключенного флажка должны отличаться.`,
    );
  }
}

function checkRequiredFields(
  schemaFields,
  selectedFields,
  operation,
  excludedFields = [],
) {
  const missing = schemaFields.filter(
    (field) =>
      field.required &&
      !selectedFields.has(field.name) &&
      !excludedFields.includes(field.name),
  );

  if (missing.length > 0) {
    throw new Error(
      `Для ${operation} не настроены обязательные поля: ${missing
        .map((field) => field.name)
        .join(', ')}.`,
    );
  }
}

export function buildForm(config, fields, layout = resolveLayout()) {
  const fieldsCode = JSON.stringify(fields, null, 2);

  return `import {
  Col,
  CustomInput,
  FormFeedback,
  FormGroup,
  Input,
  Label,
} from '${moduleSpecifier(layout, `${layout.views}/${config.name}`, layout.components)}';

const fieldsByOperation = ${fieldsCode};

export const ${config.name}Form = ({
  values,
  onChange,
  onReset,
  initialValues = {},
  changedFields = {},
  errors = {},
  disabled = false,
  isEdit = false,
}) => {
  const fields = fieldsByOperation[isEdit ? 'update' : 'create'];
  const handleChangeInput = ({ target: { name, value } }) => {
    onChange(name, value);
  };

  const handleChangeFiles = ({ target: { name, files } }) => {
    onChange(name, Array.from(files ?? []));
  };

  const handleChangeCheckbox = ({ target: { name, checked } }) => {
    const field = fields.find((item) => item.field === name);

    onChange(
      name,
      checked ? field.checkedValue : field.uncheckedValue,
    );
  };

  const handleSelectCheckbox = ({ target: { name, value } }) => {
    if (!value) {
      onReset(name);
      return;
    }
    const field = fields.find((item) => item.field === name);
    onChange(name, value === 'checked' ? field.checkedValue : field.uncheckedValue);
  };

  return (
    <>
      {fields.map((field) => {
        const name = field.field;
        const id = ${JSON.stringify(config.name + '-')} + name;
        const required = field.required;
        const error = errors[name];
        const notLoaded = isEdit && (!Object.prototype.hasOwnProperty.call(initialValues, name) || initialValues[name] === undefined);
        const unknownCheckbox = isEdit && field.input === 'checkbox' && initialValues[name] == null;

        return (
          <FormGroup row key={name}>
            <Label for={id} sm={4}>
              {field.label}
              {required && (
                <span className="text-danger"> *</span>
              )}
            </Label>

            <Col sm={8}>
              {unknownCheckbox ? (
                <>
                  <Input
                    id={id}
                    name={name}
                    type="select"
                    value={changedFields[name] ? values[name] === field.checkedValue ? 'checked' : 'unchecked' : ''}
                    required={required}
                    disabled={disabled}
                    invalid={Boolean(error)}
                    onChange={handleSelectCheckbox}>
                    <option value="">{required ? 'Выберите значение' : 'Не менять'}</option>
                    <option value="unchecked">Нет</option>
                    <option value="checked">Да</option>
                  </Input>
                  <FormFeedback>{error}</FormFeedback>
                </>
              ) : field.input === 'checkbox' ? (
                <CustomInput
                  id={id}
                  name={name}
                  type="checkbox"
                  checked={
                    (values[name] ?? field.uncheckedValue) ===
                    field.checkedValue
                  }
                  disabled={disabled}
                  invalid={Boolean(error)}
                  onChange={handleChangeCheckbox}>
                  <FormFeedback>{error}</FormFeedback>
                </CustomInput>
              ) : field.input === 'files' ? (
                <>
                  <Input
                    id={id}
                    name={name}
                    type="file"
                    multiple
                    required={required}
                    disabled={disabled}
                    invalid={Boolean(error)}
                    onChange={handleChangeFiles}
                  />
                  <FormFeedback>{error}</FormFeedback>
                </>
              ) : (
                <>
                  <Input
                    id={id}
                    name={name}
                    type={field.input}
                    value={values[name] ?? ''}
                    placeholder={notLoaded && !required ? 'Пусто — не менять' : undefined}
                    step={
                      field.input === 'number'
                        ? field.integerOnly ? 1 : 'any'
                        : undefined
                    }
                    required={required}
                    disabled={disabled}
                    invalid={Boolean(error)}
                    onChange={handleChangeInput}
                  />
                  <FormFeedback>{error}</FormFeedback>
                </>
              )}
              {notLoaded && field.input !== 'files' && (
                <small className="form-text text-muted">
                  Текущее значение не загружено. Укажите новое, только если хотите изменить его.
                </small>
              )}
            </Col>
          </FormGroup>
        );
      })}
    </>
  );
};
`;
}
