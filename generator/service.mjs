import layoutTools from '../project-layout.cjs';
const { resolveLayout, moduleSpecifier } = layoutTools;

export function buildService(config, layout = resolveLayout()) {
  const name = config.name;
  const methodsCode = JSON.stringify(config.methods, null, 2);
  const titleCode = JSON.stringify(config.title);

  return `import { rpc${config.methods.delete ? ', Filter' : ''} } from '${moduleSpecifier(layout, layout.services, layout.shared, false)}';

  const methods = ${methodsCode};
  const sourceName = ${titleCode};

  export const get${name} = async (params) => {
    return await rpc.request(methods.get, { ...params, sourceName });
  };

${config.methods.create ? `  export const post${name} = async ({ postBody, ...other }) => {
    return await rpc.request(methods.create, {
      params: postBody,
      ...other,
    });
  };` : ''}

${config.methods.update ? `  export const patch${name} = async ({ id, patchBody, ...other }) => {
    return await rpc.request(methods.update, {
      params: { id, ...patchBody },
      ...other,
    });
  };` : ''}

${config.methods.delete ? `  export const delete${name} = async ({ id, ...other }) => {
    return await rpc.request(methods.delete, {
      params: Filter.eq('id', id),
      ...other,
    });
  };` : ''}
  `;
}
