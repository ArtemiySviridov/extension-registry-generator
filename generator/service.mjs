export function buildService(config) {
  const name = config.name;
  const methodsCode = JSON.stringify(config.methods, null, 2);
  const titleCode = JSON.stringify(config.title);

  return `import { rpc, Filter } from '../shared';

  const methods = ${methodsCode};
  const sourceName = ${titleCode};

  export const get${name} = async (params) => {
    return await rpc.request(methods.get, { ...params, sourceName });
  };

  export const post${name} = async ({ postBody, ...other }) => {
    return await rpc.request(methods.create, {
      params: postBody,
      ...other,
    });
  };

  export const patch${name} = async ({ id, patchBody, ...other }) => {
    return await rpc.request(methods.update, {
      params: { id, ...patchBody },
      ...other,
    });
  };

  export const delete${name} = async ({ id, ...other }) => {
    return await rpc.request(methods.delete, {
      params: Filter.eq('id', id),
      ...other,
    });
  };
  `;
}