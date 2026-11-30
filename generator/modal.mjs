export function buildModal(config, fields) {
  const fieldsCode = JSON.stringify(fields, null, 2);
  const titleCode = JSON.stringify(config.title);

  return `import { useState } from 'react';
import { useDispatch } from 'react-redux';

import {
  Button,
  Modal,
  ModalHeader,
  ModalBody,
  ModalFooter,
  Toast,
} from '@/components';
import { providerSliceThunks } from '@/storage';

import { ${config.name}Form } from './${config.name}Form';

const fields = ${fieldsCode};
const title = ${titleCode};

export const ${config.name}Modal = ({
  editedRow,
  onClosed,
  onSaved,
}) => {
  const dispatch = useDispatch();
  const isEdit = editedRow?.id !== undefined && editedRow?.id !== null;

  const [isOpen, setIsOpen] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});

  const [values, setValues] = useState(() =>
    Object.fromEntries(
      fields.map((field) => [
        field.field,
        editedRow?.[field.field] ??
          (field.input === 'checkbox' ? field.uncheckedValue : ''),
      ]),
    ),
  );

  const handleChange = (name, value) => {
    setValues((previous) => ({
      ...previous,
      [name]: value,
    }));

    setErrors((previous) => {
      const next = { ...previous };
      delete next[name];
      return next;
    });
  };

  const handleClose = () => {
    if (!saving) {
      setIsOpen(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();

    if (saving) {
      return;
    }

    const validationErrors = {};
    const body = {};

    for (const field of fields) {
      const name = field.field;
      const value = values[name];
      const required = isEdit
        ? field.requiredOnUpdate
        : field.requiredOnCreate;
      const empty =
        value === undefined ||
        value === null ||
        (typeof value === 'string' && value.trim() === '');

      if (required && empty) {
        validationErrors[name] = 'Заполните поле';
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

    setErrors(validationErrors);

    if (Object.keys(validationErrors).length > 0) {
      return;
    }

    setSaving(true);

    let result;

    try {
      if (isEdit) {
        result = await dispatch(
          providerSliceThunks.patch${config.name}({
            prefix: '${config.name}-update',
            query: {
              id: editedRow.id,
              patchBody: body,
            },
          }),
        ).unwrap();
      } else {
        result = await dispatch(
          providerSliceThunks.post${config.name}({
            prefix: '${config.name}-create',
            query: {
              postBody: body,
            },
          }),
        ).unwrap();
      }
    } catch (error) {
      if (error.details?.length > 0) {
        setErrors(
          Object.fromEntries(
            error.details.map((detail) => [
              detail.field,
              detail.message,
            ]),
          ),
        );
      } else if (!error.abort) {
        Toast.error(error.message || 'Не удалось сохранить запись');
      }

      return;
    } finally {
      setSaving(false);
    }

    Toast.success(isEdit ? 'Изменения сохранены' : 'Запись добавлена');
    setIsOpen(false);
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