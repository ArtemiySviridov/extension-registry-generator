const { spawn } = require('node:child_process');

class CancelledError extends Error {
  constructor() {
    super('Предварительный просмотр отменён.');
    this.name = 'CancelledError';
  }
}

function parsePlan(stdout) {
  return stdout.split(/\r?\n/).flatMap((line) => {
    const match = /^(new|same|update|conflict): (.+)$/.exec(line);
    return match ? [{ status: match[1], path: match[2] }] : [];
  });
}

function runCli({ nodePath, cliPath, configPath, configText, projectRoot, write = false,
  mode = 'generate', swaggerUrl, token, onOutput = () => {}, timeoutMs = 120000, maxOutputBytes = 8 * 1024 * 1024 }) {
  return new Promise((resolve, reject) => {
    if (token?.isCancellationRequested) {
      reject(new CancelledError());
      return;
    }

    if (!['generate', 'sections', 'swagger'].includes(mode) || (mode !== 'generate' && write) ||
      (mode === 'swagger' && (typeof swaggerUrl !== 'string' || !swaggerUrl))) {
      reject(new Error('Некорректный режим запуска CLI.'));
      return;
    }
    const fromForm = configText !== undefined;
    if ((fromForm && (mode !== 'generate' || configPath !== undefined || typeof configText !== 'string')) ||
      (mode === 'generate' && !fromForm && typeof configPath !== 'string')) {
      reject(new Error('Укажите настройки формы или путь к конфигурации.'));
      return;
    }
    if (fromForm && Buffer.byteLength(configText) > 8 * 1024 * 1024) {
      reject(new Error('Слишком большой объём настроек реестра.'));
      return;
    }
    const args = mode === 'sections' ? [cliPath, '--list-sections'] : mode === 'swagger'
      ? [cliPath, '--inspect-swagger', swaggerUrl] : fromForm ? [cliPath, '--config-stdin'] : [cliPath, '--config', configPath];
    if (write) args.push('--write');
    const child = spawn(nodePath, args, {
      cwd: projectRoot,
      shell: false,
      windowsHide: true,
      stdio: [fromForm ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let bytes = 0;
    let failure;
    let inputError;
    let settled = false;
    let cancellation;

    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cancellation?.dispose();
      if (error) reject(error);
      else resolve(result);
    };
    const stop = (error) => {
      failure ??= error;
      child.kill();
    };
    const timer = setTimeout(() => stop(new Error('Генератор не завершился за 2 минуты. См. журнал Extension.')), timeoutMs);
    cancellation = token?.onCancellationRequested(() => stop(new CancelledError()));
    if (token?.isCancellationRequested) stop(new CancelledError());

    const receive = (kind, text) => {
      bytes += Buffer.byteLength(text);
      if (bytes > maxOutputBytes) {
        stop(new Error('Слишком большой вывод генератора. Запустите CLI в терминале.'));
        return;
      }
      if (kind === 'stdout') stdout += text;
      else stderr += text;
      onOutput(text);
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (text) => receive('stdout', text));
    child.stderr.on('data', (text) => receive('stderr', text));
    child.on('error', (error) => finish(error.code === 'ENOENT'
      ? new Error('Не найден Node.js. Установите Node.js 20+ или задайте Extension Registry Generator: Node Path.')
      : error));
    child.on('close', (code, signal) => {
      if (failure) return finish(failure);
      if (code !== 0) {
        const detail = stderr.trim().split(/\r?\n/).slice(-5).join('\n');
        return finish(new Error(detail || `Генератор завершился с кодом ${code ?? signal}. См. журнал Extension.`));
      }
      finish(inputError, { stdout, stderr, files: parsePlan(stdout) });
    });
    if (fromForm && child.stdin) {
      child.stdin.on('error', (error) => { inputError = error; });
      child.stdin.end(configText, 'utf8');
    }
  });
}

module.exports = { CancelledError, parsePlan, runCli };
