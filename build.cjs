const { mkdir, readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { builtinModules } = require('node:module');
const esbuild = require('esbuild');

async function buildGenerator() {
  const manifest = require('./package.json');
  const typescriptPackage = require.resolve('typescript/package.json');
  const typescript = require(typescriptPackage);
  if (typescript.version !== manifest.devDependencies.typescript || esbuild.version !== manifest.devDependencies.esbuild) {
    throw new Error('Установите закреплённые зависимости расширения: npm install в tools/vscode-registry-generator.');
  }
  const result = await esbuild.build({
    absWorkingDir: __dirname,
    entryPoints: ['generator/cli.mjs'],
    outfile: 'dist/generator.cjs',
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    legalComments: 'eof',
    sourcemap: false,
    metafile: true,
    write: false,
    logLevel: 'warning',
    plugins: [{
      name: 'typescript-optional-debug-helper',
      setup(build) {
        // Парсеру не нужны source maps; необязательный отладочный модуль не загружаем из проекта.
        build.onResolve({ filter: /^source-map-support$/ }, () => ({ path: 'source-map-support', namespace: 'optional-debug' }));
        build.onLoad({ filter: /.*/, namespace: 'optional-debug' }, () => ({ contents: 'exports.install = () => {};', loader: 'js' }));
      },
    }],
  });
  const builtins = new Set(builtinModules.map((name) => name.replace(/^node:/, '')));
  for (const output of Object.values(result.metafile.outputs)) {
    for (const dependency of output.imports) {
      if (dependency.external && !builtins.has(dependency.path.replace(/^node:/, ''))) {
        throw new Error(`В генераторе осталась внешняя зависимость: ${dependency.path}`);
      }
    }
  }
  const dist = path.join(__dirname, 'dist');
  await mkdir(dist, { recursive: true });
  for (const file of result.outputFiles) await writeFile(file.path, file.contents);
  await esbuild.build({
    absWorkingDir: __dirname, entryPoints: ['web/form.js'], outfile: 'dist/form.js',
    bundle: true, platform: 'browser', target: 'es2020', logLevel: 'warning',
  });
  await writeFile(path.join(dist, 'form.css'), await readFile(path.join(__dirname, 'web/form.css')));
  const typescriptRoot = path.dirname(typescriptPackage);
  const license = await readFile(path.join(typescriptRoot, 'LICENSE.txt'), 'utf8');
  const notices = await readFile(path.join(typescriptRoot, 'ThirdPartyNoticeText.txt'), 'utf8');
  await writeFile(path.join(dist, 'THIRD_PARTY_NOTICES.txt'),
    `Bundled dependency: TypeScript ${typescript.version}\n\n${license}\n\n${notices}`);
  console.log('Built dist/generator.cjs with TypeScript included; no external npm dependencies.');
}

if (require.main === module) {
  buildGenerator().catch((error) => { console.error(error); process.exitCode = 1; });
}

module.exports = { buildGenerator };
