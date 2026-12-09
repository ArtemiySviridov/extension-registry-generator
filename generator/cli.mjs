import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { validateConfig } from './config.mjs';
import { buildModel } from './model.mjs';
import { buildService } from './service.mjs';
import { outputFiles } from './output.mjs';
import { planServiceExport, planProviderRegistration, planRouteRegistration, listRegistrySections } from './registrations.mjs';

import {
  loadSwagger,
  getRegistryFields,
  validateRpcMethods,
  getRequestFields,
  describeSwagger,
} from './swagger.mjs';

import { prepareForm, buildForm } from './form.mjs';
import { buildModal } from './modal.mjs';

import { buildPage, buildPageIndex } from './page.mjs';
import projectSettings from '../project-settings.cjs';
const { readProjectSettings } = projectSettings;

async function readConfigInput() {
  process.stdin.setEncoding('utf8');
  let content = '';
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > 8 * 1024 * 1024) throw new Error('Слишком большой объём настроек реестра.');
    content += chunk;
  }
  return content;
}

async function main() {
  const { values } = parseArgs({
    options: {
      config: {
        type: 'string',
      },
      'config-stdin': { type: 'boolean', default: false },
      help: {
        type: 'boolean',
        short: 'h',
      },
      write: {
        type: 'boolean',
        default: false,
      },
      'list-sections': {
        type: 'boolean',
        default: false,
      },
      'inspect-swagger': {
        type: 'string',
      },
    },
  });

  if (values.config && values['config-stdin']) throw new Error('Выберите один источник: --config или --config-stdin.');

  if (values['inspect-swagger'] && !values.help) {
    if (values.write || values.config || values['config-stdin'] || values['list-sections']) {
      throw new Error('--inspect-swagger используется отдельно от --config, --write и --list-sections.');
    }
    const url = new URL(values['inspect-swagger']);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Swagger должен быть доступен по HTTP или HTTPS.');
    console.log(JSON.stringify(describeSwagger(await loadSwagger(url.href))));
    return;
  }

  if (values['list-sections'] && !values.help) {
    if (values.write || values.config || values['config-stdin']) throw new Error('--list-sections используется отдельно от --config и --write.');
    const settings = await readProjectSettings(process.cwd());
    for (const warning of settings.warnings) console.error(warning);
    console.log(JSON.stringify(await listRegistrySections(process.cwd(), settings.paths)));
    return;
  }

  if (values.help || (!values.config && !values['config-stdin'])) {
    console.log(
      'Использование: npm run generate:registry -- --config registry.config.json [--write]',
    );
    console.log('Настройки из формы без файла: --config-stdin [--write]');
    console.log('Список разделов без обращения к Swagger: --list-sections');
    console.log('Методы и поля JSON-спецификации: --inspect-swagger <URL>');

    return;
  }

  const fileContent = values['config-stdin'] ? await readConfigInput() : await readFile(values.config, 'utf8');
  const config = JSON.parse(fileContent);

  const settings = await readProjectSettings(process.cwd());
  for (const warning of settings.warnings) console.error(warning);
  const layout = settings.paths;
  if (config && typeof config === 'object' && !Array.isArray(config) &&
    (config.swaggerUrl === undefined || config.swaggerUrl === '')) config.swaggerUrl = settings.swaggerUrl;
  validateConfig(config);

  console.log('Загружаем спецификацию Swagger...');

  const document = await loadSwagger(config.swaggerUrl);

  validateRpcMethods(document, config.methods);

  const fields = getRegistryFields(
    document,
    config.methods.get,
  );

  const createFields = config.methods.create ? getRequestFields(
    document,
    config.methods.create,
  ) : [];

  const updateFields = config.methods.update ? getRequestFields(
    document,
    config.methods.update,
  ) : [];

  const formFields = prepareForm(
    config,
    createFields,
    updateFields,
  );

  if (config.methods.create) {
    console.log('Настроенные поля формы добавления:');
    console.table(formFields.create);
  }
  if (config.methods.update) {
    console.log('Настроенные поля формы изменения:');
    console.table(formFields.update);
  }

  console.log('Поля запроса добавления:');
  console.table(createFields);

  console.log('Поля запроса изменения:');
  console.table(updateFields);

  const projectRoot = process.cwd();

  const files = [
    {
      path: resolve(
        projectRoot,
        layout.models,
        `${config.name}.model.jsx`,
      ),
      content: buildModel(config, fields),
    },
    {
      path: resolve(
        projectRoot,
        layout.services,
        `${config.name}.service.js`,
      ),
      content: buildService(config, layout),
    },
    ...(config.methods.create || config.methods.update ? [{
      path: resolve(
        projectRoot,
        layout.views,
        config.name,
        `${config.name}Form.jsx`,
      ),
      content: buildForm(config, formFields, layout),
    },
    {
      path: resolve(
        projectRoot,
        layout.views,
        config.name,
        `${config.name}Modal.jsx`,
      ),
      content: buildModal(config, formFields, layout),
    }] : []),
    {
      path: resolve(
        projectRoot,
        layout.views,
        config.name,
        `${config.name}.jsx`,
      ),
      content: buildPage(config, layout),
    },
    {
      path: resolve(
        projectRoot,
        layout.views,
        config.name,
        'index.js',
      ),
      content: buildPageIndex(config),
    },
  ];

  const serviceExport = await planServiceExport(config, projectRoot, layout);
  files.push(serviceExport);

  const providerRegistration = await planProviderRegistration(config, projectRoot, layout);
  files.push(providerRegistration);

  files.push(...await planRouteRegistration(config, projectRoot, layout));

  await outputFiles(files, values.write);
}

main().catch((error) => {
  console.error(`Ошибка: ${error.message}`);
  process.exitCode = 1;
});
