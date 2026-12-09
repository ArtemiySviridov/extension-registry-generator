import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import ts from 'typescript';
import layoutTools from '../project-layout.cjs';
const { resolveLayout, moduleSpecifier, matchesModule } = layoutTools;

export async function planServiceExport(config, projectRoot, layout = resolveLayout()) {
  const filePath = resolve(projectRoot, layout.services, 'index.js');
  const originalContent = await readFile(filePath, 'utf8');

  const source = ts.createSourceFile(
    filePath,
    originalContent,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );

  if (source.parseDiagnostics.length > 0) {
    throw new Error(`В файле ${filePath} есть синтаксические ошибки.`);
  }

  const modulePath = './' + config.name + '.service';
  const alreadyExported = source.statements.some((statement) => (
    ts.isExportDeclaration(statement) &&
    !statement.exportClause &&
    statement.moduleSpecifier &&
    ts.isStringLiteral(statement.moduleSpecifier) &&
    [modulePath, modulePath + '.js'].includes(statement.moduleSpecifier.text)
  ));

  const exportLine = `export * from '${modulePath}';`;
  const newline = originalContent.includes('\r\n') ? '\r\n' : '\n';
  const separator = originalContent.length === 0 || originalContent.endsWith('\n')
    ? ''
    : newline;

  return {
    path: filePath,
    originalContent,
    content: alreadyExported
      ? originalContent
      : originalContent + separator + exportLine + newline,
    preview: exportLine,
  };
}

function unwrapExpression(node) {
  while (node && (
    ts.isAsExpression(node) || ts.isParenthesizedExpression(node) ||
    ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node)
  )) {
    node = node.expression;
  }
  return node;
}

function getVariableInitializer(source, name) {
  const declarations = source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations])
    .filter((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === name);
  if (declarations.length !== 1 || !declarations[0].initializer) {
    throw new Error(`Не найдено однозначное объявление ${name} в ${source.fileName}.`);
  }
  return unwrapExpression(declarations[0].initializer);
}

function describeObject(object, name) {
  if (!object || !ts.isObjectLiteralExpression(object)) {
    throw new Error(`Объявление ${name} должно быть объектом.`);
  }
  const properties = new Map();
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property) || (
      !ts.isIdentifier(property.name) && !ts.isStringLiteral(property.name)
    )) {
      throw new Error(`Неподдерживаемое объявление в ${name}: требуется явное свойство.`);
    }
    const key = property.name.text;
    if (properties.has(key)) {
      throw new Error(`Конфликт: свойство ${name}.${key} объявлено несколько раз.`);
    }
    properties.set(key, property);
  }

  return { object, properties };
}

function getRegistrationObject(source, name) {
  return describeObject(getVariableInitializer(source, name), name);
}

function sourceEdits(source) {
  const original = source.text;
  const newline = original.includes('\r\n') ? '\r\n' : '\n';
  const edits = new Map();
  const addEdit = (position, text) => edits.set(position, (edits.get(position) ?? '') + text);
  const appendEntries = (container, entries, lines, indent = '  ') => {
    if (lines.length === 0) return;
    if (entries.length > 0 && !entries.hasTrailingComma) {
      addEdit(entries[entries.length - 1].end, ',');
    }
    const close = container.end - 1;
    const lineStart = original.lastIndexOf('\n', close - 1) + 1;
    const ownLine = /^\s*$/.test(original.slice(lineStart, close));
    addEdit(
      ownLine ? lineStart : close,
      (ownLine ? '' : newline) + lines.map((line) => indent + line).join(newline) + newline,
    );
  };
  const apply = () => {
    let content = original;
    for (const [position, text] of [...edits].sort(([a], [b]) => b - a)) {
      content = content.slice(0, position) + text + content.slice(position);
    }
    if (ts.createSourceFile(source.fileName, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS).parseDiagnostics.length > 0) {
      throw new Error(`Не удалось подготовить синтаксически корректный файл ${source.fileName}.`);
    }
    return content;
  };
  return { newline, addEdit, appendEntries, apply };
}

function bindingNames(name) {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) => (
    ts.isBindingElement(element) ? bindingNames(element.name) : []
  ));
}

function isMember(node, objectName, memberName) {
  node = unwrapExpression(node);
  return node && ts.isPropertyAccessExpression(node) && !node.questionDotToken &&
    ts.isIdentifier(node.expression) && node.expression.text === objectName &&
    node.name.text === memberName;
}

function matchesThunk(node, type, key, service) {
  node = unwrapExpression(node);
  if (!node || !ts.isCallExpression(node) || node.questionDotToken || node.typeArguments ||
    !ts.isIdentifier(node.expression) || node.expression.text !== 'createSlice' ||
    node.arguments.length !== 3) return false;

  const serviceArgument = unwrapExpression(node.arguments[2]);
  return isMember(node.arguments[0], 'TYPE_SLICE', type) &&
    isMember(node.arguments[1], 'PROVIDER_SLICE_NAMES', key) &&
    ts.isIdentifier(serviceArgument) && serviceArgument.text === service;
}

export async function planProviderRegistration(config, projectRoot, layout = resolveLayout()) {
  if (!/^[A-Z][A-Za-z0-9]*$/.test(config.name)) {
    throw new Error('Некорректное имя реестра для подключения Redux.');
  }

  const from = layout.storage + '/provider-slices';
  const serviceModule = moduleSpecifier(layout, from, layout.services);
  const isServiceModule = (specifier) => matchesModule(layout, from, specifier, layout.services);
  const filePath = resolve(projectRoot, from, 'providerSlices.ts');
  const originalContent = await readFile(filePath, 'utf8');
  const source = ts.createSourceFile(
    filePath, originalContent, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS,
  );
  if (source.parseDiagnostics.length > 0) {
    throw new Error(`В файле ${filePath} есть синтаксические ошибки.`);
  }

  const names = getRegistrationObject(source, 'PROVIDER_SLICE_NAMES');
  const thunks = getRegistrationObject(source, 'providerSliceThunks');
  const imports = source.statements.filter(ts.isImportDeclaration);
  const { newline, addEdit, appendEntries, apply } = sourceEdits(source);
  const preview = [];
  const missingImports = [];
  const missingNames = [];
  const missingThunks = [];

  for (const [method, prefix, type] of [
    ['get', 'get', 'GET'], ['create', 'post', 'OTHER'], ['update', 'patch', 'OTHER'], ['delete', 'delete', 'OTHER'],
  ]) {
    if (!config.methods[method]) continue;
    const service = prefix + config.name;
    const key = prefix.toUpperCase() + '_' + config.name.toUpperCase();
    const bindings = [];

    for (const declaration of imports) {
      const clause = declaration.importClause;
      if (!clause) continue;
      if (clause.name?.text === service) bindings.push({ valid: false });
      const named = clause.namedBindings;
      if (named && ts.isNamespaceImport(named) && named.name.text === service) {
        bindings.push({ valid: false });
      } else if (named && ts.isNamedImports(named)) {
        for (const entry of named.elements) {
          if (entry.name.text !== service) continue;
          bindings.push({ valid:
            isServiceModule(declaration.moduleSpecifier.text) &&
            !clause.isTypeOnly && !entry.isTypeOnly &&
            (entry.propertyName ?? entry.name).text === service,
          });
        }
      }
    }

    const localCollision = source.statements.some((statement) => {
      if (ts.isVariableStatement(statement)) {
        return statement.declarationList.declarations.some((declaration) => (
          bindingNames(declaration.name).includes(service)
        ));
      }
      return (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) && statement.name?.text === service;
    });
    if (localCollision || bindings.length > 1 || bindings.some((binding) => !binding.valid)) {
      throw new Error(`Конфликт импорта: имя ${service} уже занято.`);
    }
    if (bindings.length === 0) missingImports.push(service);

    const existingName = names.properties.get(key);
    const value = unwrapExpression(existingName?.initializer);
    if (existingName && (!ts.isStringLiteral(value) || value.text !== service)) {
      throw new Error(`Конфликт: PROVIDER_SLICE_NAMES.${key} имеет другое значение.`);
    }
    for (const [otherKey, property] of names.properties) {
      const otherValue = unwrapExpression(property.initializer);
      if (otherKey !== key && ts.isStringLiteral(otherValue) && otherValue.text === service) {
        throw new Error(`Конфликт: операция ${service} уже зарегистрирована как ${otherKey}.`);
      }
    }
    if (!existingName) missingNames.push(`${key}: '${service}',`);

    const existingThunk = thunks.properties.get(service);
    if (existingThunk && !matchesThunk(existingThunk.initializer, type, key, service)) {
      throw new Error(`Конфликт: providerSliceThunks.${service} имеет другое объявление.`);
    }
    for (const [otherKey, property] of thunks.properties) {
      const initializer = unwrapExpression(property.initializer);
      if (otherKey === service || !ts.isCallExpression(initializer) ||
        !ts.isIdentifier(initializer.expression) || initializer.expression.text !== 'createSlice') continue;
      const otherService = unwrapExpression(initializer.arguments[2]);
      if (isMember(initializer.arguments[1], 'PROVIDER_SLICE_NAMES', key) ||
        (otherService && ts.isIdentifier(otherService) && otherService.text === service)) {
        throw new Error(`Конфликт: операция ${service} уже используется в providerSliceThunks.${otherKey}.`);
      }
    }
    if (!existingThunk) {
      missingThunks.push(`${service}: createSlice(TYPE_SLICE.${type}, PROVIDER_SLICE_NAMES.${key}, ${service}),`);
    }
  }

  if (missingImports.length > 0) {
    const target = imports.find((declaration) => (
      isServiceModule(declaration.moduleSpecifier.text) &&
      declaration.importClause && !declaration.importClause.isTypeOnly &&
      declaration.importClause.namedBindings &&
      ts.isNamedImports(declaration.importClause.namedBindings)
    ));
    if (target) {
      const named = target.importClause.namedBindings;
      appendEntries(named, named.elements, missingImports.map((name) => name + ','));
    } else {
      const position = source.statements[0]?.getStart(source) ?? originalContent.length;
      addEdit(position, `import { ${missingImports.join(', ')} } from '${serviceModule}';${newline}`);
    }
    preview.push('Импорт из ' + serviceModule + ': ' + missingImports.join(', '));
  }

  appendEntries(names.object, names.object.properties, missingNames);
  appendEntries(thunks.object, thunks.object.properties, missingThunks);
  preview.push(...missingNames, ...missingThunks);

  const content = apply();
  return { path: filePath, originalContent, content, preview: preview.join(newline) };
}

export async function listRegistrySections(projectRoot, layout = resolveLayout()) {
  const sources = await Promise.all(['routesNames.ts', 'routes.ts'].map(async (file) => {
    const filePath = resolve(projectRoot, layout.shared, file);
    const source = ts.createSourceFile(filePath, await readFile(filePath, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    if (source.parseDiagnostics.length) throw new Error(`В файле ${filePath} есть синтаксические ошибки.`);
    return source;
  }));
  const names = getRegistrationObject(sources[0], 'NAMES');
  const addresses = new Map([...names.properties].flatMap(([key, property]) => {
    const value = unwrapExpression(property.initializer);
    return ts.isStringLiteral(value) ? [[key, value.text]] : [];
  }));
  const routesSource = sources[1];
  const components = new Set(routesSource.statements.filter(ts.isImportDeclaration)
    .filter((node) => matchesModule(layout, layout.shared, node.moduleSpecifier.text, layout.views + '/RefsPage') &&
      node.importClause?.name && !node.importClause.isTypeOnly)
    .map((node) => node.importClause.name.text));
  const array = getVariableInitializer(routesSource, 'routes');
  if (!ts.isArrayLiteralExpression(array)) throw new Error('Объявление routes должно быть массивом.');
  const sections = [];
  for (const element of array.elements) {
    const route = describeObject(unwrapExpression(element), 'элемент routes');
    const component = unwrapExpression(route.properties.get('component')?.initializer);
    if (!component || !ts.isIdentifier(component) || !components.has(component.text)) continue;
    const props = describeObject(unwrapExpression(route.properties.get('props')?.initializer), 'props раздела');
    const items = unwrapExpression(props.properties.get('items')?.initializer);
    if (!items || !ts.isArrayLiteralExpression(items)) continue;
    const routePath = unwrapExpression(route.properties.get('path')?.initializer);
    let routeName;
    if (routePath && ts.isPropertyAccessExpression(routePath) && ts.isIdentifier(routePath.expression) &&
      routePath.expression.text === 'NAMES') {
      routeName = routePath.name.text;
    } else if (routePath && ts.isStringLiteral(routePath)) {
      const matches = [...addresses].filter(([, address]) => address === routePath.text);
      if (matches.length === 1) routeName = matches[0][0];
    }
    const sectionPath = addresses.get(routeName);
    if (!routeName || !/^[A-Z][A-Z0-9_]*$/.test(routeName) || !sectionPath ||
      !/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(sectionPath)) continue;
    if (sections.some((section) => section.routeName === routeName || section.path === sectionPath)) {
      throw new Error(`Неоднозначный раздел справочников ${routeName}.`);
    }
    const title = unwrapExpression(route.properties.get('name')?.initializer);
    sections.push({ routeName, path: sectionPath, title: title && ts.isStringLiteral(title) ? title.text : routeName });
  }
  return sections.sort((a, b) => a.title.localeCompare(b.title, 'ru'));
}

export async function planRouteRegistration(config, projectRoot, layout = resolveLayout()) {
  if (!/^[A-Z][A-Za-z0-9]*$/.test(config.name) ||
    ![config.routeName, config.parentRouteName].every((name) => typeof name === 'string' && /^[A-Z][A-Z0-9_]*$/.test(name)) ||
    config.routeName === config.parentRouteName) {
    throw new Error('Некорректные имена для подключения маршрута.');
  }

  const normalizeAddress = (address) => address.replace(/\/+$/, '').toLowerCase() || '/';
  const readSource = async (name) => {
    const path = resolve(projectRoot, layout.shared, name);
    const originalContent = await readFile(path, 'utf8');
    const source = ts.createSourceFile(path, originalContent, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    if (source.parseDiagnostics.length > 0) throw new Error(`В файле ${path} есть синтаксические ошибки.`);
    return { path, originalContent, source, edits: sourceEdits(source), preview: [] };
  };
  const namesFile = await readSource('routesNames.ts');
  const routesFile = await readSource('routes.ts');
  const imports = routesFile.source.statements.filter(ts.isImportDeclaration);
  if (!imports.some((declaration) => (
    declaration.importClause?.name?.text === 'NAMES' && !declaration.importClause.isTypeOnly &&
    matchesModule(layout, layout.shared, declaration.moduleSpecifier.text, layout.shared + '/routesNames')
  ))) {
    throw new Error('В routes.ts требуется импорт NAMES из routesNames.');
  }
  const names = getRegistrationObject(namesFile.source, 'NAMES');
  const addresses = new Map();
  for (const [key, property] of names.properties) {
    const value = unwrapExpression(property.initializer);
    if (!ts.isStringLiteral(value)) throw new Error(`NAMES.${key}: требуется строковый адрес.`);
    addresses.set(key, value.text);
  }
  if (!addresses.has(config.parentRouteName)) {
    throw new Error(`Не найден родительский маршрут NAMES.${config.parentRouteName}.`);
  }
  if (addresses.has(config.routeName) && addresses.get(config.routeName) !== config.route) {
    throw new Error(`Конфликт: NAMES.${config.routeName} содержит другой адрес.`);
  }
  for (const [key, address] of addresses) {
    if (key !== config.routeName && normalizeAddress(address) === normalizeAddress(config.route)) {
      throw new Error(`Конфликт: адрес ${config.route} уже занят NAMES.${key}.`);
    }
  }
  addresses.set(config.routeName, config.route);
  if (!names.properties.has(config.routeName)) {
    const line = `${config.routeName}: ${JSON.stringify(config.route)},`;
    namesFile.edits.appendEntries(names.object, names.object.properties, [line]);
    namesFile.preview.push(line);
  }

  const getAddress = (node) => {
    node = unwrapExpression(node);
    if (ts.isStringLiteral(node)) return node.text;
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'NAMES') {
      const address = addresses.get(node.name.text);
      if (address !== undefined) return address;
    }
    throw new Error('Не удалось определить адрес маршрута: требуется строка или NAMES.<имя>.');
  };
  const routeArray = getVariableInitializer(routesFile.source, 'routes');
  if (!ts.isArrayLiteralExpression(routeArray)) throw new Error('Объявление routes должно быть массивом.');
  const routes = routeArray.elements.map((element) => {
    const route = describeObject(unwrapExpression(element), 'элемент routes');
    const path = route.properties.get('path');
    return { ...route, address: path ? getAddress(path.initializer) : undefined };
  });
  const parents = routes.filter((route) => route.address === addresses.get(config.parentRouteName));
  if (parents.length !== 1) throw new Error('Не найден однозначный родительский раздел в routes.');
  const parent = parents[0];
  const parentComponent = unwrapExpression(parent.properties.get('component')?.initializer);
  if (!parentComponent || !ts.isIdentifier(parentComponent) || !imports.some((declaration) => (
    matchesModule(layout, layout.shared, declaration.moduleSpecifier.text, layout.views + '/RefsPage') &&
    declaration.importClause?.name?.text === parentComponent.text && !declaration.importClause.isTypeOnly
  ))) {
    throw new Error('Родительский раздел должен использовать компонент RefsPage.');
  }
  const props = describeObject(unwrapExpression(parent.properties.get('props')?.initializer), 'props родительского раздела');
  const items = unwrapExpression(props.properties.get('items')?.initializer);
  if (!items || !ts.isArrayLiteralExpression(items)) {
    throw new Error('У родительского раздела должен быть явный массив props.items.');
  }
  const links = items.elements.filter((item) => getAddress(item) === config.route);
  if (links.length > 1) throw new Error('Конфликт: ссылка на реестр повторяется в родительском разделе.');

  const pageTarget = layout.views + '/' + config.name;
  const pageModule = moduleSpecifier(layout, layout.shared, pageTarget);
  const isPageModule = (specifier) => matchesModule(layout, layout.shared, specifier, pageTarget);
  const bindings = [];
  for (const statement of routesFile.source.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (!clause) continue;
      if (clause.name?.text === config.name) {
        bindings.push(!clause.isTypeOnly && isPageModule(statement.moduleSpecifier.text));
      }
      const named = clause.namedBindings;
      if (named && ts.isNamespaceImport(named) && named.name.text === config.name) bindings.push(false);
      if (named && ts.isNamedImports(named)) {
        for (const entry of named.elements) {
          if (entry.name.text === config.name) {
            bindings.push(!clause.isTypeOnly && !entry.isTypeOnly &&
              entry.propertyName?.text === 'default' && isPageModule(statement.moduleSpecifier.text));
          }
        }
      }
    } else if (ts.isVariableStatement(statement)) {
      if (statement.declarationList.declarations.some((declaration) => bindingNames(declaration.name).includes(config.name))) {
        bindings.push(false);
      }
    } else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) &&
      statement.name?.text === config.name) bindings.push(false);
  }
  if (bindings.length > 1 || bindings.includes(false)) {
    throw new Error(`Конфликт: имя компонента ${config.name} уже занято.`);
  }
  if (bindings.length === 0) {
    const line = `import ${config.name} from '${pageModule}';`;
    const position = routesFile.source.statements[0]?.getStart(routesFile.source) ?? routesFile.originalContent.length;
    routesFile.edits.addEdit(position, line + routesFile.edits.newline);
    routesFile.preview.push(line);
  }

  const matches = routes.filter((route) => route.address !== undefined &&
    normalizeAddress(route.address) === normalizeAddress(config.route));
  if (matches.length > 1) throw new Error(`Конфликт: адрес ${config.route} объявлен несколько раз в routes.`);
  for (const route of routes) {
    const component = unwrapExpression(route.properties.get('component')?.initializer);
    if (component && ts.isIdentifier(component) && component.text === config.name && !matches.includes(route)) {
      throw new Error(`Конфликт: компонент ${config.name} уже подключён по другому адресу.`);
    }
  }
  if (matches.length === 1) {
    const route = matches[0];
    const component = unwrapExpression(route.properties.get('component')?.initializer);
    const title = unwrapExpression(route.properties.get('name')?.initializer);
    const exact = unwrapExpression(route.properties.get('exact')?.initializer);
    if (route.address !== config.route || !component || !ts.isIdentifier(component) || component.text !== config.name ||
      !title || !ts.isStringLiteral(title) || title.text !== config.title || exact?.kind !== ts.SyntaxKind.TrueKeyword) {
      throw new Error(`Конфликт: существующий маршрут ${config.route} имеет другие настройки.`);
    }
  } else {
    const newline = routesFile.edits.newline;
    const lines = [
      '  {',
      `    path: NAMES.${config.routeName},`,
      '    exact: true,',
      `    name: ${JSON.stringify(config.title)},`,
      `    component: ${config.name},`,
      '  },',
    ];
    // Точный маршрут ставим перед общими маршрутами и страницей 404.
    routesFile.edits.addEdit(routeArray.getStart(routesFile.source) + 1, newline + lines.join(newline) + newline);
    routesFile.preview.push(lines.join(newline));
  }
  if (links.length === 0) {
    routesFile.edits.appendEntries(items, items.elements, [`NAMES.${config.routeName},`], '        ');
    routesFile.preview.push(`В ${config.parentRouteName}.props.items: NAMES.${config.routeName}`);
  }

  return [namesFile, routesFile].map((file) => ({
    path: file.path,
    originalContent: file.originalContent,
    content: file.edits.apply(),
    preview: file.preview.join(file.edits.newline),
  }));
}
