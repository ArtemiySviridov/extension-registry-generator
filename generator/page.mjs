import layoutTools from '../project-layout.cjs';
const { resolveLayout, moduleSpecifier } = layoutTools;

export function buildPage(config, layout = resolveLayout()) {
  const name = config.name;
  const sliceKey = name.toUpperCase();
  const canCreate = Boolean(config.methods.create);
  const canUpdate = Boolean(config.methods.update);
  const canDelete = Boolean(config.methods.delete);
  const hasForm = canCreate || canUpdate;
  const from = `${layout.views}/${name}`;
  const module = (key, suffix = '') => moduleSpecifier(layout, from, layout[key] + suffix);

  return `import { useCallback, ${canDelete ? 'useRef, ' : ''}useState } from 'react';
import { useDispatch } from 'react-redux';

import {
${canCreate || canUpdate || canDelete ? '  Button,\n' : ''}  ButtonToolbar,
  Card,
  Container,
  RefreshButton,
  TableElement,
  Toast,
${canDelete ? '  YesNoModal,\n' : ''}} from '${module('components')}';

import { MIN_HEIGHT_MAIN_CARD, pageSizeList } from '${module('models')}';
import { ${name}ColumnDefs } from '${module('models', '/' + name + '.model')}';

import {
  useDataParams,
  useDeepCompareEffect,
  useLazyRef,
  useSliceSelector,
} from '${module('shared')}';

import { generateGetQueryParams } from '${module('shared', '/utils')}';

import {
  PROVIDER_SLICE_NAMES,
  providerSliceThunks,
  abortSlice,
} from '${module('storage', '/provider-slices')}';

${hasForm ? `import { ${name}Modal } from './${name}Modal';` : ''}

export const ${name} = () => {
  const dispatch = useDispatch();

  const [state, setState] = useState(() => ({
    data: null,
    selRow: {},
    refreshId: 0,
${hasForm ? '    editedRow: {},\n    isOpenModal: false,\n' : ''}  }));

  const { data, selRow${hasForm ? ', editedRow, isOpenModal' : ''} } = state;

${canDelete ? `  const deleteButtonRef = useRef(null);
  const deleteIdRef = useRef(null);` : ''}

  const columnDefs = useLazyRef(() => ${name}ColumnDefs()).current;

  const [params, setParams] = useDataParams({
    prefix: 'p1',
    defaultValues: {
      page: 1,
      size: pageSizeList[0].value,
    },
  });

  const { loading, error } = useSliceSelector({
    name: PROVIDER_SLICE_NAMES.GET_${sliceKey},
  });

${canDelete ? `  const { loading: deleting } = useSliceSelector({
    name: PROVIDER_SLICE_NAMES.DELETE_${sliceKey},
    prefix: '${name}-delete',
  });` : ''}

  useDeepCompareEffect(() => {
    if (!params) {
      return;
    }

    let active = true;

    const loadData = async () => {
      setState((prev) => ({ ...prev, data: null }));

      try {
        const result = await dispatch(
          providerSliceThunks.get${name}({
            query: {
              params: generateGetQueryParams({ params }),
            },
          }),
        ).unwrap();

        if (!active) {
          return;
        }

        setState((prev) => ({
          ...prev,
          data: result,
          selRow:
            result?.content?.find((row) => row.id === prev.selRow?.id) ??
            result?.content?.[0] ??
            {},
        }));
      } catch (requestError) {
        if (active && !requestError.abort) {
          Toast.error(requestError.message || 'Не удалось загрузить записи');
        }
      }
    };

    loadData();

    return () => {
      active = false;

      dispatch(
        abortSlice({
          name: PROVIDER_SLICE_NAMES.GET_${sliceKey},
        }),
      );
    };
  }, [
    Boolean(params),
    params?.filter,
    params?.sort,
    params?.page,
    params?.size,
    state.refreshId,
  ]);

  const handleRowClick = useCallback((selRow) => {
    setState((prev) => ({ ...prev, selRow }));
  }, []);

  const handleRefresh = useCallback(() => {
    setState((prev) => ({ ...prev, refreshId: prev.refreshId + 1 }));
  }, []);

${canDelete ? `  const handleDelete = useCallback(async () => {
    const id = deleteIdRef.current;

    if (deleting || id === undefined || id === null) {
      return;
    }

    deleteIdRef.current = null;

    try {
      const result = await dispatch(
        providerSliceThunks.delete${name}({
          prefix: '${name}-delete',
          query: { id },
        }),
      ).unwrap();

      const accepted = result?.naccepted > 0;

      if (accepted && !result?.nrejected) {
        Toast.success('Запись удалена');

        setState((prev) => ({
          ...prev,
          selRow: prev.selRow?.id === id ? {} : prev.selRow,
        }));
      } else {
        Toast.error(
          result?.detail?.[0]?.message || 'Не удалось удалить запись',
        );
      }

      if (accepted) {
        handleRefresh();
      }
    } catch (requestError) {
      if (!requestError.abort) {
        Toast.error(requestError.message || 'Не удалось удалить запись');
      }
    }
  }, [dispatch, deleting, handleRefresh]);` : ''}

${canCreate ? `  const handleAdd = useCallback(() => {
    setState((prev) => ({ ...prev, isOpenModal: true, editedRow: {} }));
  }, []);` : ''}

${canUpdate ? `  const handleEdit = useCallback((row) => {
    if (
${canDelete ? '      !deleting &&\n' : ''}      row?.id !== undefined &&
      row?.id !== null
    ) {
      setState((prev) => ({ ...prev, isOpenModal: true, editedRow: row }));
    }
  }, [${canDelete ? 'deleting' : ''}]);` : ''}

${hasForm ? `  const handleClosedModal = useCallback(() => {
    setState((prev) => ({ ...prev, isOpenModal: false, editedRow: {} }));
  }, []);` : ''}

${canUpdate || canDelete ? '  const canEdit = selRow?.id !== undefined && selRow?.id !== null;' : ''}

  if (!params) {
    return null;
  }

  return (
    <Container fluid className="d-flex flex-column h-100">
      <ButtonToolbar className="mb-3">
${canCreate ? `        <Button
          className="btn-margin"
${canDelete ? '          disabled={deleting}\n' : ''}          onClick={handleAdd}
        >
          Добавить
        </Button>` : ''}

${canUpdate ? `        <Button
          className="btn-margin"
          disabled={loading${canDelete ? ' || deleting' : ''} || !canEdit}
          onClick={() => handleEdit(selRow)}>
          Редактировать
        </Button>` : ''}

${canDelete ? `        <Button
          innerRef={deleteButtonRef}
          color="danger"
          className="btn-margin"
          disabled={loading || deleting || !canEdit}
          onClick={() => {
            deleteIdRef.current = selRow.id;
          }}>
          {deleting ? 'Удаление...' : 'Удалить'}
        </Button>

        <YesNoModal
          target={deleteButtonRef}
          message="Удалить выбранную запись?"
          onYesClick={handleDelete}
          onNoClick={() => {
            deleteIdRef.current = null;
          }}
        />` : ''}

        <RefreshButton
          className="btn-margin ml-auto"
          loading={loading}
          handleRefresh={handleRefresh}
        />
      </ButtonToolbar>

      <Card
        className="flex-grow-1 h-0 overflow-auto"
        style={{ minHeight: MIN_HEIGHT_MAIN_CARD }}>
        <TableElement
          data={data}
          loading={loading}
          error={error}
          selRow={selRow}
          tableName="${name}Table"
          columnDefs={columnDefs}
          params={params}
          onChangeParam={setParams}
          onClick={handleRowClick}
${canUpdate ? '          onDoubleClick={handleEdit}\n' : ''}          navigate
        />
      </Card>

${hasForm ? `      {isOpenModal && (
        <${name}Modal
          editedRow={editedRow}
          onClosed={handleClosedModal}
          onSaved={handleRefresh}
        />
      )}` : ''}
    </Container>
  );
};
`;
}

export function buildPageIndex(config) {
  return `export { ${config.name} as default } from './${config.name}';\n`;
}
