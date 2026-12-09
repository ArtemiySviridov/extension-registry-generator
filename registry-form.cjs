const { randomBytes } = require('node:crypto');
const { selectProject } = require('./workspace.cjs');
const { runCli: defaultRunCli, CancelledError } = require('./runner.cjs');
const { urlError } = require('./api-schema.cjs');
const { buildConfig, validateSections, validateMetadata } = require('./registry-form-model.cjs');

const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

function formHtml(webview, vscode, extensionUri) {
  const nonce = randomBytes(24).toString('base64');
  const resource = (file) => escape(webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', file)));
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${escape(webview.cspSource)}; script-src 'nonce-${nonce}';">
<title>Новый реестр</title><link rel="stylesheet" href="${resource('form.css')}">
</head><body><main id="app" aria-busy="true"><h1>Новый реестр</h1><p role="status">Чтение настроек проекта…</p></main>
<script nonce="${nonce}" src="${resource('form.js')}"></script></body></html>`;
}

function createRegistryForm(vscode, output, context, createRegistry, runCli = defaultRunCli) {
  let panel;
  let opening = false;
  return async () => {
    if (panel) { panel.reveal(); return; }
    if (opening) return;
    opening = true;
    try {
      const project = await selectProject(vscode);
      if (!project) return;
      const projectRoot = project.folder.uri.fsPath;
      const projectSettings = project.settings;
      for (const warning of projectSettings.warnings) output.appendLine(warning);
      const nodePath = vscode.workspace.getConfiguration('extensionRegistryGenerator', project.folder.uri).get('nodePath', 'node');
      if (typeof nodePath !== 'string' || !nodePath.trim()) throw new Error('Укажите команду Node.js в настройке Node Path.');
      const invoke = async (mode, swaggerUrl) => {
        const result = await vscode.window.withProgress({
          location: vscode.ProgressLocation.Notification,
          title: mode === 'sections' ? 'Extension: чтение разделов справочников' : 'Extension: чтение Swagger',
          cancellable: true,
        }, (_progress, token) => runCli({ nodePath, cliPath: project.cliPath, projectRoot, mode, swaggerUrl, token }));
        return JSON.parse(result.stdout);
      };
      const sections = validateSections(await invoke('sections'));
      const current = vscode.window.createWebviewPanel('extensionRegistryGenerator.form', 'Новый реестр', vscode.ViewColumn.One, {
        enableScripts: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'dist')],
      });
      panel = current;
      context.subscriptions.push(current);
      let disposed = false;
      let busy = false;
      let metadata;
      let metadataUrl;
      let metadataRevision = 0;
      let status = projectSettings.warnings.join('\n');
      let errors = {};
      const send = (message) => { if (!disposed) void current.webview.postMessage(message); };
      const subscriptions = [];
      subscriptions.push(current.onDidDispose(() => {
        disposed = true;
        if (panel === current) panel = undefined;
        subscriptions.forEach((subscription) => subscription.dispose());
      }));
      subscriptions.push(current.webview.onDidReceiveMessage(async (message) => {
        if (!message || typeof message !== 'object') return;
        if (message.type === 'ready') {
          send({ type: 'init', sections, projectName: project.folder.name, defaults: { swaggerUrl: projectSettings.swaggerUrl }, metadata, metadataUrl, metadataRevision, busy, status, errors });
          return;
        }
        if (!['load', 'generate'].includes(message.type) || busy || disposed) return;
        busy = true;
        errors = {};
        status = message.type === 'load' ? 'Загрузка Swagger…' : 'Проверка настроек…';
        send({ type: 'status', busy, status, errors });
        try {
          if (!vscode.workspace.isTrusted) throw new Error('Команда доступна только в доверенной рабочей папке.');
          if (message.type === 'load') {
            const url = typeof message.url === 'string' ? message.url.trim() : '';
            const error = urlError(url);
            if (error) { errors = { swaggerUrl: error }; status = 'Исправьте адрес Swagger.'; return; }
            const result = validateMetadata(await invoke('swagger', url));
            if (disposed) return;
            metadata = result;
            metadataUrl = url;
            metadataRevision += 1;
            status = 'Swagger загружен. Выберите методы и настройте поля.';
            send({ type: 'metadata', metadata, metadataUrl, metadataRevision });
            return;
          }
          const result = buildConfig(message.draft, sections, metadata, metadataUrl);
          errors = result.errors;
          if (!result.config) { status = 'Исправьте отмеченные поля.'; return; }
          if (disposed) return;
          status = 'Подготовка плана создания…';
          send({ type: 'status', busy, status, errors });
          const outcome = await createRegistry({ config: result.config, projectRoot, projectSettingsSource: projectSettings.source, isCancelled: () => disposed });
          status = {
            created: 'Реестр создан. Можно открыть страницу в приложении.',
            unchanged: 'Реестр уже создан: файлы и подключения совпадают.',
            cancelled: 'Создание отменено. Настройки остались в форме.',
            failed: 'Создать реестр не удалось. Подробности — в уведомлении и журнале Extension.',
            busy: 'Другая генерация уже выполняется. Дождитесь её завершения.',
          }[outcome] ?? 'Просмотр плана завершён. Результат — в уведомлениях и журнале Extension.';
        } catch (error) {
          if (error instanceof CancelledError) status = 'Операция отменена. Настройки остались в форме.';
          else {
            status = error.message;
            errors = { general: error.message };
            output.appendLine('Ошибка формы: ' + error.message);
          }
        } finally {
          busy = false;
          send({ type: 'status', busy, status, errors });
        }
      }));
      current.webview.html = formHtml(current.webview, vscode, context.extensionUri);
    } catch (error) {
      if (error instanceof CancelledError) return;
      output.appendLine('Ошибка формы: ' + error.message);
      void vscode.window.showErrorMessage('Extension: ' + error.message);
    } finally { opening = false; }
  };
}

module.exports = { createRegistryForm, formHtml };
