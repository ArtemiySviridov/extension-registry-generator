const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { runCli, parsePlan, CancelledError } = require('../runner.cjs');

async function fixture(t, code) {
  const root = await mkdtemp(path.join(tmpdir(), 'extension-extension-runner-'));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('extension-extension-runner-'));
    await rm(root, { recursive: true, force: true });
  });
  const projectRoot = path.join(root, 'project with spaces & symbols');
  await mkdir(projectRoot);
  const cliPath = path.join(projectRoot, 'fake cli.mjs');
  await writeFile(cliPath, code);
  return { projectRoot, cliPath, nodePath: process.execPath, configPath: path.join(projectRoot, 'config & data.json') };
}

test('План распознаёт все статусы и пути с пробелами', () => {
  assert.deepEqual(parsePlan('log\r\nnew: C:\\with spaces\\page.jsx\r\nconflict: /project/model.js\nsame: /x\nupdate: /y'), [
    { status: 'new', path: 'C:\\with spaces\\page.jsx' },
    { status: 'conflict', path: '/project/model.js' },
    { status: 'same', path: '/x' },
    { status: 'update', path: '/y' },
  ]);
});

test('CLI получает отдельные аргументы, cwd и --write без оболочки', async (t) => {
  const options = await fixture(t, "console.log(JSON.stringify({args:process.argv.slice(2),cwd:process.cwd()}));");
  const result = await runCli({ ...options, write: true });
  const received = JSON.parse(result.stdout);
  assert.deepEqual(received.args, ['--config', options.configPath, '--write']);
  assert.equal(received.cwd, options.projectRoot);
});

test('Чтение разделов запускается без конфига и записи', async (t) => {
  const options = await fixture(t, 'console.log(JSON.stringify(process.argv.slice(2)));');
  const result = await runCli({ ...options, mode: 'sections' });
  assert.deepEqual(JSON.parse(result.stdout), ['--list-sections']);
  await assert.rejects(runCli({ ...options, mode: 'sections', write: true }), /Некорректный режим/);
});

test('Чтение Swagger передаёт URL отдельным аргументом и запрещает запись', async (t) => {
  const options = await fixture(t, 'console.log(JSON.stringify(process.argv.slice(2)));');
  const swaggerUrl = 'http://fixture.invalid/v3/api-docs?a=1&b=2';
  const result = await runCli({ ...options, mode: 'swagger', swaggerUrl });
  assert.deepEqual(JSON.parse(result.stdout), ['--inspect-swagger', swaggerUrl]);
  await assert.rejects(runCli({ ...options, mode: 'swagger', swaggerUrl, write: true }), /Некорректный режим/);
});

test('Журнал получает stdout и stderr, UTF-8 не повреждается', async (t) => {
  const options = await fixture(t, "process.stdout.write('План реестра');process.stderr.write('Ошибка');");
  let logs = '';
  const result = await runCli({ ...options, onOutput: (text) => { logs += text; } });
  assert.equal(result.stdout, 'План реестра');
  assert.equal(result.stderr, 'Ошибка');
  assert.ok(logs.includes('План реестра') && logs.includes('Ошибка'));
});

test('Ошибка CLI и отсутствие Node.js превращаются в понятные ошибки', async (t) => {
  const options = await fixture(t, "console.error('Ошибка: конфликт');process.exitCode=1;");
  await assert.rejects(runCli(options), /Ошибка: конфликт/);
  await assert.rejects(runCli({ ...options, nodePath: path.join(options.projectRoot, 'missing-node') }), /Не найден Node.js/);
});

test('Предварительный просмотр можно отменить', async (t) => {
  const options = await fixture(t, 'setInterval(()=>{},1000);');
  let listener;
  let disposed = false;
  const token = { isCancellationRequested: false, onCancellationRequested(fn) {
    listener = fn;
    return { dispose() { disposed = true; } };
  } };
  const running = runCli({ ...options, token });
  listener();
  await assert.rejects(running, CancelledError);
  assert.equal(disposed, true);
  await assert.rejects(runCli({ ...options, token: { isCancellationRequested: true } }), CancelledError);
});

test('Время выполнения и размер вывода ограничены', async (t) => {
  const options = await fixture(t, 'setInterval(()=>{},1000);');
  await assert.rejects(runCli({ ...options, timeoutMs: 50 }), /не завершился/);
  await writeFile(options.cliPath, "process.stdout.write('x'.repeat(1000));");
  await assert.rejects(runCli({ ...options, maxOutputBytes: 10 }), /Слишком большой вывод/);
});


test('Настройки формы передаются через stdin, включая UTF-8 и символы оболочки', async (t) => {
  const options = await fixture(t, `let text='';process.stdin.setEncoding('utf8');for await(const chunk of process.stdin)text+=chunk;console.log(JSON.stringify({args:process.argv.slice(2),config:JSON.parse(text)}));`);
  const config = { title: 'Реестр ~ & "данные"', name: 'Sample', padding: 'x'.repeat(150000) };
  const { configPath, ...direct } = options;
  const result = await runCli({ ...direct, configText: JSON.stringify(config), write: true });
  const received = JSON.parse(result.stdout);
  assert.deepEqual(received.args, ['--config-stdin', '--write']);
  assert.deepEqual(received.config, config);
  await assert.rejects(runCli({ ...options, configText: '{}' }), /настройки формы или путь/);
  await assert.rejects(runCli({ ...direct, configText: '{}', mode: 'sections' }), /настройки формы или путь/);
  await assert.rejects(runCli({ ...direct, configText: 'x'.repeat(8 * 1024 * 1024 + 1) }), /Слишком большой объём/);
  await assert.rejects(runCli({ ...direct, configText: '{}', nodePath: 'missing-registry-node' }), /Не найден Node.js/);
});

test('Раннее завершение CLI не вызывает необработанную ошибку stdin', async (t) => {
  const options = await fixture(t, "console.error('Ошибка: неверная конфигурация');process.exit(1);");
  const { configPath, ...direct } = options;
  await assert.rejects(runCli({ ...direct, configText: 'x'.repeat(1024 * 1024) }), /неверная конфигурация/);
});


test('Настоящий CLI проверяет полученный из stdin JSON до записи файлов', async (t) => {
  const options = await fixture(t, '');
  const { configPath, ...direct } = options;
  direct.cliPath = path.resolve(__dirname, '../dist/generator.cjs');
  await assert.rejects(runCli({ ...direct, configText: '{', write: true }), /JSON/);
  await assert.rejects(runCli({ ...direct, configText: '{}', write: true }), /methods:.*методами API/);
});
