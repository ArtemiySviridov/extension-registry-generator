const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, writeFile, rm, symlink } = require('node:fs/promises');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { readProjectSettings, CONFIG_NAME } = require('../project-settings.cjs');
const { resolveLayout, moduleSpecifier, matchesModule } = require('../project-layout.cjs');

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'registry-project-settings-'));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('registry-project-settings-'));
    await rm(root, { force: true, recursive: true });
  });
  return { root, save: (value) => writeFile(path.join(root, CONFIG_NAME), typeof value === 'string' ? value : JSON.stringify(value)) };
}

test('Отсутствующий файл использует исходные пути и пустой Swagger', async (t) => {
  const f = await fixture(t);
  const settings = await readProjectSettings(f.root);
  assert.deepEqual(settings.paths, resolveLayout());
  assert.equal(settings.swaggerUrl, '');
  assert.equal(settings.source, null);
  assert.deepEqual(settings.warnings, []);
});

test('BOM, неполные настройки и неизвестные будущие параметры поддерживаются', async (t) => {
  const f = await fixture(t);
  await f.save('\uFEFF' + JSON.stringify({ version: 1, swaggerUrl: ' https://example.invalid/api ',
    paths: { sourceRoot: 'app', services: 'app\\api', models: 'data/models' }, future: {} }));
  const settings = await readProjectSettings(f.root);
  assert.equal(settings.swaggerUrl, 'https://example.invalid/api');
  assert.equal(settings.paths.services, 'app/api');
  assert.equal(settings.paths.views, 'app/views');
  assert.equal(settings.paths.models, 'data/models');
  assert.deepEqual(settings.warnings, []);
});

test('Повреждённый JSON и версия формата дают предупреждение и значения по умолчанию', async (t) => {
  const f = await fixture(t);
  for (const value of ['{broken', 'null', '[]', { version: 2 }]) {
    await f.save(value);
    const settings = await readProjectSettings(f.root);
    assert.deepEqual(settings.paths, resolveLayout());
    assert.equal(settings.warnings.length, 1);
    assert.equal(settings.swaggerUrl, '');
  }
});

test('Неверный Swagger не сбрасывает корректные пути', async (t) => {
  const f = await fixture(t);
  for (const swaggerUrl of [123, 'ftp://example.invalid/api', 'https://user:password@example.invalid/api']) {
    await f.save({ swaggerUrl, paths: { views: 'src/screens' } });
    const settings = await readProjectSettings(f.root);
    assert.equal(settings.paths.views, 'src/screens');
    assert.equal(settings.swaggerUrl, '');
    assert.equal(settings.warnings.length, 1);
  }
});

test('Ошибки путей не подменяются молча значениями по умолчанию', async (t) => {
  const f = await fixture(t);
  for (const views of ['', '../outside', 'src/../screens', '/tmp/screens', 'C:\\screens', '\\\\server\\screens', "src/screens'bad", 123]) {
    await f.save({ paths: { views } });
    await assert.rejects(readProjectSettings(f.root), /paths.views/);
  }
  await f.save({ paths: { service: 'src/api' } });
  await assert.rejects(readProjectSettings(f.root), /paths.service/);
});

test('Символическая ссылка за пределы проекта не допускается', async (t) => {
  const f = await fixture(t);
  const project = path.join(f.root, 'project');
  const outside = path.join(f.root, 'outside');
  await mkdir(project);
  await mkdir(outside);
  try {
    await symlink(outside, path.join(project, 'screens'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) {
      t.skip('Среда не разрешает создание символических ссылок/junction.');
      return;
    }
    throw error;
  }
  await writeFile(path.join(project, CONFIG_NAME), JSON.stringify({ paths: { views: 'screens' } }));
  await assert.rejects(readProjectSettings(project), /за пределы проекта/);
});

test('Импорты используют @ внутри sourceRoot и относительные пути за его пределами', () => {
  const layout = resolveLayout({ sourceRoot: 'app', views: 'screens', services: 'app/api', shared: 'common' });
  assert.equal(moduleSpecifier(layout, 'screens/Registry', layout.services), '@/api');
  assert.equal(moduleSpecifier(layout, 'screens/Registry', layout.shared), '../../common');
  assert.equal(moduleSpecifier(layout, 'app/api', layout.shared, false), '../../common');
  assert.equal(matchesModule(layout, 'common', '../screens/RefsPage/index.jsx', 'screens/RefsPage'), true);
  assert.equal(matchesModule(layout, 'app/storage/provider-slices', '@/api/index.js', 'app/api'), true);
  assert.equal(matchesModule(layout, 'common', '@/views/RefsPage', 'screens/RefsPage'), false);
});
