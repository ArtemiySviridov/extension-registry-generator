const path = require('node:path');

const directoryKeys = ['views', 'services', 'models', 'shared', 'storage', 'components'];

function safeRelative(value, key) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`paths.${key}: укажите непустой относительный путь.`);
  const normalized = value.trim().replaceAll('\\', '/');
  if (path.posix.isAbsolute(normalized) || path.win32.isAbsolute(normalized) ||
    normalized.split('/').includes('..') || /[\x00-\x1f<>:"|?*'`$#]/.test(normalized)) {
    throw new Error(`paths.${key}: требуется путь внутри проекта без .., абсолютного адреса и специальных символов.`);
  }
  const result = path.posix.normalize(normalized).replace(/\/$/, '');
  if (!result || result === '.') throw new Error(`paths.${key}: укажите папку внутри проекта.`);
  return result;
}

function resolveLayout(paths = {}) {
  if (!paths || typeof paths !== 'object' || Array.isArray(paths)) throw new Error('paths: ожидается объект с путями проекта.');
  const sourceRoot = safeRelative(paths.sourceRoot === undefined ? 'src' : paths.sourceRoot, 'sourceRoot');
  const layout = { sourceRoot };
  for (const key of directoryKeys) layout[key] = safeRelative(paths[key] === undefined ? `${sourceRoot}/${key}` : paths[key], key);
  for (const key of Object.keys(paths)) {
    if (key !== 'sourceRoot' && !directoryKeys.includes(key)) throw new Error(`Неизвестная настройка paths.${key}.`);
  }
  return layout;
}

// The project's existing @ alias continues to point to sourceRoot.
function moduleSpecifier(layout, fromDirectory, target, preferAlias = true) {
  const relativeToSource = path.posix.relative(layout.sourceRoot, target);
  if (preferAlias && relativeToSource && relativeToSource !== '..' && !relativeToSource.startsWith('../')) return '@/' + relativeToSource;
  const relative = path.posix.relative(fromDirectory, target) || '.';
  return relative.startsWith('.') ? relative : './' + relative;
}

function matchesModule(layout, fromDirectory, specifier, target) {
  if (typeof specifier !== 'string') return false;
  const resolved = specifier.startsWith('@/') ? path.posix.join(layout.sourceRoot, specifier.slice(2))
    : specifier.startsWith('.') ? path.posix.join(fromDirectory, specifier) : undefined;
  const normalize = (value) => path.posix.normalize(value).replace(/\.(?:jsx?|tsx?)$/, '').replace(/\/index$/, '');
  return resolved !== undefined && normalize(resolved) === normalize(target);
}

function projectFiles(layout) {
  return [`${layout.shared}/routesNames.ts`, `${layout.shared}/routes.ts`,
    `${layout.services}/index.js`, `${layout.storage}/provider-slices/providerSlices.ts`];
}

module.exports = { directoryKeys, resolveLayout, moduleSpecifier, matchesModule, projectFiles };
