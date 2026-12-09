import layoutTools from '../project-layout.cjs';
const { resolveLayout, moduleSpecifier } = layoutTools;

export function buildModal(config, fields, layout = resolveLayout()) {
  const module = (key) => moduleSpecifier(layout, `${layout.views}/${config.name}`, layout[key]);
  const fieldsCode = JSON.stringify(fields, null, 2);
  const titleCode = JSON.stringify(config.title);
  const createCall = `result = await dispatch(
          providerSliceThunks.post${config.name}({
            prefix: '${config.name}-create',
            query: {
              postBody: body,
            },
          }),
        ).unwrap();`;
  const updateCall = `result = await dispatch(
          providerSliceThunks.patch${config.name}({
            prefix: '${config.name}-update',
            query: {
              id: editedRow.id,
              patchBody: body,
            },
          }),
        ).unwrap();`;
  const saveCode = config.methods.create && config.methods.update
    ? `if (isEdit) {
        ${updateCall}
      } else {
        ${createCall}
      }`
    : config.methods.update ? updateCall : createCall;

  return `import { useState } from 'react';
import { useDispatch } from 'react-redux';

import {
  Button,
  Modal,
  ModalHeader,
  ModalBody,
  ModalFooter,
  Toast,
} from '${module('components')}';
import { providerSliceThunks } from '${module('storage')}';

import { ${config.name}Form } from './${config.name}Form';

const fieldsByOperation = ${fieldsCode};
const title = ${titleCode};

const readFileData = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
  reader.onerror = () => reject(new Error('Не удалось прочитать файл «' + file.name + '»'));
  reader.onabort = reader.onerror;
  reader.readAsDataURL(file);
});

const initialValue = (field, initialValues) => field.input === 'files' ? []
  : initialValues[field.field] ?? (field.input === 'checkbox' ? field.uncheckedValue : '');

export const ${config.name}Modal = ({
  editedRow,
  onClosed,
  onSaved,
}) => {
  const dispatch = useDispatch();
  const isEdit = editedRow?.id !== undefined && editedRow?.id !== null;
  const fields = fieldsByOperation[isEdit ? 'update' : 'create'];

  const [state, setState] = useState(() => {
    const initialValues = { ...editedRow };

    return {
      isOpen: true,
      saving: false,
      errors: {},
      initialValues,
      values: Object.fromEntries(
        fields.map((field) => [field.field, initialValue(field, initialValues)]),
      ),
      changedFields: {},
    };
  });

  const { isOpen, saving, errors, initialValues, values, changedFields } = state;

  const handleChange = (name, value) => {
    const field = fields.find((item) => item.field === name);
    if (!field) return;
    const loaded = Object.prototype.hasOwnProperty.call(initialValues, name) && initialValues[name] !== undefined;
    const normalize = (item) => field.input === 'number' && item !== '' && item !== null && item !== undefined
      ? Number(item) : item;
    const original = field.input === 'checkbox' ? initialValues[name] : initialValue(field, initialValues);
    const empty = value === undefined || value === null ||
      (typeof value === 'string' && value.trim() === '') || (Array.isArray(value) && value.length === 0);
    const changed = field.input === 'files' ? !empty
      : loaded ? !Object.is(normalize(value), normalize(original)) : !empty;
    setState((prev) => {
      const errors = { ...prev.errors };
      delete errors[name];

      return {
        ...prev,
        changedFields: { ...prev.changedFields, [name]: changed },
        values: { ...prev.values, [name]: value },
        errors,
      };
    });
  };

  const handleReset = (name) => {
    const field = fields.find((item) => item.field === name);
    if (!field) return;

    setState((prev) => {
      const errors = { ...prev.errors };
      delete errors[name];

      return {
        ...prev,
        values: { ...prev.values, [name]: initialValue(field, prev.initialValues) },
        changedFields: { ...prev.changedFields, [name]: false },
        errors,
      };
    });
  };

  const handleClose = () => {
    if (!saving) {
      setState((prev) => ({ ...prev, isOpen: false }));
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();

    if (saving${!config.methods.create ? ' || !isEdit' : !config.methods.update ? ' || isEdit' : ''}) {
      return;
    }

    const validationErrors = {};
    const body = {};

    for (const field of fields) {
      const name = field.field;
      const changed = changedFields[name] === true;
      const loaded = Object.prototype.hasOwnProperty.call(initialValues, name) && initialValues[name] !== undefined;
      if (isEdit && !loaded && !changed) {
        if (field.required) validationErrors[name] = 'Укажите новое значение';
        continue;
      }
      const value = isEdit && !changed && field.input !== 'files' ? initialValues[name] : values[name];
      const required = field.required;
      const empty =
        value === undefined ||
        value === null ||
        (typeof value === 'string' && value.trim() === '') ||
        (Array.isArray(value) && value.length === 0);

      if (required && empty) {
        validationErrors[name] = 'Заполните поле';
        continue;
      }

      if (field.input === 'files' && empty) {
        continue;
      }

      if (isEdit && !changed) {
        body[name] = value;
        continue;
      }

      if (field.input === 'number' && !empty) {
        const number = Number(value);

        if (!Number.isFinite(number)) {
          validationErrors[name] = 'Введите число';
          continue;
        }

        if (field.integerOnly && !Number.isInteger(number)) {
          validationErrors[name] = 'Введите целое число';
          continue;
        }

        body[name] = number;
      } else {
        body[name] = empty ? null : value;
      }
    }

    if (Object.keys(validationErrors).length > 0) {
      setState((prev) => ({ ...prev, errors: validationErrors }));
      return;
    }

    if (isEdit && (!Object.values(changedFields).some(Boolean) || Object.keys(body).length === 0)) {
      setState((prev) => ({ ...prev, isOpen: false }));
      return;
    }

    setState((prev) => ({ ...prev, errors: {}, saving: true }));

    let result;

    try {
      for (const field of fields.filter((item) => item.input === 'files' && body[item.field])) {
        try {
          body[field.field] = await Promise.all(body[field.field].map(async (file) => ({
            [field.fileArray.nameField]: file.name,
            [field.fileArray.dataField]: await readFileData(file),
          })));
        } catch (error) {
          setState((prev) => ({ ...prev, errors: { [field.field]: error.message } }));
          return;
        }
      }
      ${saveCode}
    } catch (error) {
      if (error.details?.length > 0) {
        setState((prev) => ({
          ...prev,
          errors: Object.fromEntries(
            error.details.map((detail) => [detail.field, detail.message]),
          ),
        }));
      } else if (!error.abort) {
        Toast.error(error.message || 'Не удалось сохранить запись');
      }

      return;
    } finally {
      setState((prev) => ({ ...prev, saving: false }));
    }

    Toast.success(isEdit ? 'Изменения сохранены' : 'Запись добавлена');
    setState((prev) => ({ ...prev, isOpen: false }));
    onSaved?.(result);
  };

  return (
    <Modal
      backdrop="static"
      keyboard={!saving}
      isOpen={isOpen}
      centered
      onClosed={onClosed}>
      <ModalHeader>
        {isEdit ? 'Редактирование: ' : 'Добавление: '}
        {title}
      </ModalHeader>

      <form onSubmit={handleSubmit}>
        <ModalBody>
          <${config.name}Form
            values={values}
            onChange={handleChange}
            onReset={handleReset}
            initialValues={initialValues}
            changedFields={changedFields}
            errors={errors}
            disabled={saving}
            isEdit={isEdit}
          />
        </ModalBody>

        <ModalFooter className="justify-content-between">
          <Button type="submit" disabled={saving}>
            {saving ? 'Сохранение...' : isEdit ? 'Сохранить' : 'Добавить'}
          </Button>

          <Button
            type="button"
            outline
            color="primary"
            disabled={saving}
            onClick={handleClose}>
            Отмена
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
};
`;
}
