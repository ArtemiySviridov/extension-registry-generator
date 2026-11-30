export function buildModel(config, fields) {
  const columns = config.columns.map((column) => {
    const swaggerField = fields.find((field) => field.name === column.field);

    if (!swaggerField) {
      throw new Error(
        `Поле ${column.field} отсутствует в ответе ${config.methods.get}.`,
      );
    }

    return {
      field: column.field,
      headerName: column.headerName ?? swaggerField.label,
      width: column.width ?? 200,
    };
  });

  const columnsCode = JSON.stringify(columns, null, 2);

  return `export const ${config.name}ColumnDefs = () => ${columnsCode};\n`;
}