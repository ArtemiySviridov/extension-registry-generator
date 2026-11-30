export function prepareForm(config, createFields, updateFields) {
  const configuredFields = config.form?.fields;

  if (!Array.isArray(configuredFields) || configuredFields.length === 0) {
    throw new Error('form.fields: укажи хотя бы одно поле формы.');
  }

  const usedFields = new Set();

  const fields = configuredFields.map((item, index) => {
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

    if (usedFields.has(item.field)) {
      throw new Error(`${prefix}: поле ${item.field} указано повторно.`);
    }

    usedFields.add(item.field);

    const createField = createFields.find(
      (field) => field.name === item.field,
    );

    const updateField = updateFields.find(
      (field) => field.name === item.field,
    );

    if (!createField || !updateField) {
      throw new Error(
        `Поле ${item.field} должно присутствовать в запросах добавления и изменения.`,
      );
    }

    if (!['text', 'number', 'checkbox'].includes(item.input)) {
      throw new Error(
        `${prefix}.input: поддерживаются text, number и checkbox.`,
      );
    }

    const schemas = [createField, updateField];

    if (
      item.input === 'text' &&
      schemas.some((field) => field.type !== 'string')
    ) {
      throw new Error(`Поле ${item.field}: text ожидает строковый тип.`);
    }

    if (
      item.input === 'number' &&
      schemas.some((field) => !['integer', 'number'].includes(field.type))
    ) {
      throw new Error(`Поле ${item.field}: number ожидает числовой тип.`);
    }

    if (item.input === 'checkbox') {
      validateCheckbox(item, schemas);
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

    return {
      ...item,
      label: item.label ?? createField.label,
      requiredOnCreate: item.requiredOnCreate ?? item.required ?? createField.required,
      requiredOnUpdate: item.requiredOnUpdate ?? item.required ?? updateField.required,
      integerOnly: schemas.some((field) => field.type === 'integer'),
    };
  });

  checkRequiredFields(createFields, usedFields, 'добавления');
  checkRequiredFields(updateFields, usedFields, 'изменения', ['id']);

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

export function buildForm(config, fields) {
  const fieldsCode = JSON.stringify(fields, null, 2);

  return `import {
  Col,
  CustomInput,
  FormFeedback,
  FormGroup,
  Input,
  Label,
} from '@/components';

const fields = ${fieldsCode};

export const ${config.name}Form = ({
  values,
  onChange,
  errors = {},
  disabled = false,
  isEdit = false,
}) => {
  const handleChangeInput = ({ target: { name, value } }) => {
    onChange(name, value);
  };

  const handleChangeCheckbox = ({ target: { name, checked } }) => {
    const field = fields.find((item) => item.field === name);

    onChange(
      name,
      checked ? field.checkedValue : field.uncheckedValue,
    );
  };

  return (
    <>
      {fields.map((field) => {
        const name = field.field;
        const id = ${JSON.stringify(config.name + '-')} + name;
        const required = isEdit
          ? field.requiredOnUpdate
          : field.requiredOnCreate;
        const error = errors[name];

        return (
          <FormGroup row key={name}>
            <Label for={id} sm={4}>
              {field.label}
              {required && (
                <span className="text-danger"> *</span>
              )}
            </Label>

            <Col sm={8}>
              {field.input === 'checkbox' ? (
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
              ) : (
                <>
                  <Input
                    id={id}
                    name={name}
                    type={field.input}
                    value={values[name] ?? ''}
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
            </Col>
          </FormGroup>
        );
      })}
    </>
  );
};
`;
}
