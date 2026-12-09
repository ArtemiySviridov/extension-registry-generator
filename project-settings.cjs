const { readFile, realpath } = require('node:fs/promises');
const path = require('node:path');
const { urlError } = require('./api-schema.cjs');
const { resolveLayout, projectFiles } = require('./project-layout.cjs');

const CONFIG_NAME = 'registry-generator.config.json';

async function assertProjectPaths(projectRoot, layout) {
  const root = await realpath(projectRoot);
  for (const relative of [...Object.values(layout), ...projectFiles(layout)]) {
    let existing = path.resolve(projectRoot, relative);
    while (true) {
      try {
        const resolved = await realpath(existing);
        const inside = path.relative(root, resolved);
        if (inside === '..' || inside.startsWith('..' + path.sep) || path.isAbsolute(inside)) {
          throw new Error(`Путь ${relative} ведёт за пределы проекта через символическую ссылку.`);
        }
        break;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        const parent = path.dirname(existing);
        if (parent === existing) throw error;
        existing = parent;
      }
    }
  }
}

async function readProjectSettings(projectRoot) {
  const filePath = path.join(projectRoot, CONFIG_NAME);
  let source = null;
  try { source = await readFile(filePath, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  let config = {};
  const warnings = [];
  if (source !== null) {
    try {
      config = JSON.parse(source.replace(/^\uFEFF/, ''));
      if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('ожидается JSON-объект');
      if (config.version !== undefined && config.version !== 1) throw new Error('поддерживается только version: 1');
    } catch (error) {
      config = {};
      warnings.push(`${CONFIG_NAME}: ${error.message}. Используются настройки по умолчанию.`);
    }
  }
  const paths = resolveLayout(config.paths);
  await assertProjectPaths(projectRoot, paths);
  let swaggerUrl = '';
  if (config.swaggerUrl !== undefined) {
    if (typeof config.swaggerUrl !== 'string') warnings.push(`${CONFIG_NAME}: swaggerUrl должен быть строкой. Введите адрес вручную.`);
    else {
      const value = config.swaggerUrl.trim();
      const error = value && urlError(value);
      if (error) warnings.push(`${CONFIG_NAME}: ${error} Введите адрес вручную.`);
      else swaggerUrl = value;
    }
  }
  return { paths, swaggerUrl, warnings, filePath, source };
}

module.exports = { CONFIG_NAME, readProjectSettings, assertProjectPaths };
