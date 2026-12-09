const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { runCli: defaultRunCli, CancelledError } = require('./runner.cjs');
const { selectProject } = require('./workspace.cjs');

const CREATE = 'Создать';
const normalized = (file) => process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);

async function readOptional(file) {
  try { return await readFile(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function createRegistryCommand(vscode, output, preview, runCli = defaultRunCli) {
  let running = false;

  return async (request = {}) => {
    if (running) {
      void vscode.window.showInformationMessage('Команда создания реестра уже выполняется.');
      return 'busy';
    }
    running = true;
    try {
      const project = await selectProject(vscode, request.projectRoot);
      if (!project || request.isCancelled?.()) return 'cancelled';
      const projectRoot = project.folder.uri.fsPath;
      if (request.projectSettingsSource !== undefined && request.projectSettingsSource !== project.settings.source) {
        throw new Error('Настройки проекта изменились после открытия формы. Закройте форму и откройте её заново.');
      }
      const fromForm = request.config !== undefined;
      let document;
      let configPath;
      let configText;
      if (fromForm) {
        // Snapshot the settings: editing the form must not change an approved plan.
        configText = JSON.stringify(request.config);
      } else {
        const chosen = request.configUri ? [request.configUri] : await vscode.window.showOpenDialog({
          title: 'Выберите сохранённые настройки реестра (JSON)',
          openLabel: 'Показать план',
          canSelectFiles: true,
          canSelectFolders: false,
          canSelectMany: false,
          filters: { 'Настройки реестра (JSON)': ['json'] },
          defaultUri: vscode.Uri.file(path.join(projectRoot, 'registry.config.json')),
        });
        if (!chosen?.length) return 'cancelled';
        if (chosen[0].scheme !== 'file') throw new Error('Выберите локальный JSON-файл конфигурации.');
        document = await vscode.workspace.openTextDocument(chosen[0]);
        if (document.isDirty) {
          const answer = await vscode.window.showWarningMessage('Перед генерацией сохраните выбранный конфиг.', 'Сохранить');
          if (answer !== 'Сохранить' || !await document.save()) return 'cancelled';
        }
        configPath = chosen[0].fsPath;
        configText = await readFile(configPath, 'utf8');
      }
      const config = JSON.parse(configText);
      const nodePath = vscode.workspace.getConfiguration('extensionRegistryGenerator', project.folder.uri).get('nodePath', 'node');
      if (typeof nodePath !== 'string' || !nodePath.trim()) throw new Error('Укажите команду Node.js в настройке Node Path.');
      output.clear();
      for (const warning of project.settings.warnings) output.appendLine(warning);
      output.appendLine(`Проект: ${projectRoot}`);
      output.appendLine(fromForm ? 'Источник: настройки формы' : `Конфиг: ${configPath}`);
      const options = { nodePath, cliPath: project.cliPath, ...(fromForm ? { configText } : { configPath }), projectRoot, onOutput: (text) => output.append(text) };
      const plan = await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: 'Extension: подготовка плана реестра',
        cancellable: true,
      }, (_progress, token) => runCli({ ...options, token }));
      if (request.isCancelled?.()) return 'cancelled';
      await preview.show(`${fromForm ? 'Настройки формы' : 'Настройки: ' + configPath}\nПроект: ${projectRoot}\n\nnew — новый файл; update — дополнить общий файл; same — уже совпадает; conflict — требуется исправление.\n\n${plan.stdout}${plan.stderr ? '\n' + plan.stderr : ''}`);
      if (request.isCancelled?.()) return 'cancelled';
      if (!plan.files.length) throw new Error('CLI не вернул список файлов. Проверьте его версию и журнал Extension.');
      if (plan.files.some((file) => file.status === 'conflict')) {
        throw new Error('В плане есть конфликты. Исправьте их и повторите команду. Файлы не записаны.');
      }
      if (plan.files.every((file) => file.status === 'same')) {
        void vscode.window.showInformationMessage('Реестр уже создан: все файлы и подключения совпадают.');
        return 'unchanged';
      }
      const snapshots = [];
      for (const file of plan.files) {
        const relative = path.relative(projectRoot, file.path);
        if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
          throw new Error('CLI вернул путь за пределами выбранного проекта.');
        }
        snapshots.push({ ...file, content: await readOptional(file.path) });
      }
      const changed = snapshots.filter((file) => file.status !== 'same');
      const answer = await vscode.window.showInformationMessage(
        `План открыт в редакторе. Создать реестр «${config.title ?? config.name}»? Изменяемых файлов: ${changed.length}.`,
        CREATE, 'Отмена',
      );
      if (answer !== CREATE || request.isCancelled?.()) return 'cancelled';
      if (!vscode.workspace.isTrusted) throw new Error('Команда доступна только в доверенной рабочей папке.');
      if (await readOptional(project.settings.filePath) !== project.settings.source) {
        throw new Error('Настройки проекта изменились после просмотра плана. Повторите команду.');
      }
      if (!fromForm && (document.isDirty || await readFile(configPath, 'utf8') !== configText)) {
        throw new Error('Конфиг изменился после просмотра плана. Повторите команду.');
      }
      for (const file of snapshots) {
        if (await readOptional(file.path) !== file.content) {
          throw new Error(`Файл изменился после просмотра плана: ${file.path}. Повторите команду.`);
        }
      }
      const dirty = vscode.workspace.textDocuments.find((doc) => doc.isDirty && doc.uri.scheme === 'file' &&
        (normalized(project.settings.filePath) === normalized(doc.uri.fsPath) ||
          changed.some((file) => normalized(file.path) === normalized(doc.uri.fsPath))));
      if (dirty) throw new Error(`Сохраните изменения в ${dirty.uri.fsPath} и повторите команду.`);
      output.appendLine('\nЗапись файлов...');
      await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: 'Extension: создание реестра',
        cancellable: false,
      }, () => {
        if (request.isCancelled?.()) throw new CancelledError();
        if (!vscode.workspace.isTrusted) throw new Error('Команда доступна только в доверенной рабочей папке.');
        return runCli({ ...options, write: true });
      });
      output.appendLine('\nГенерация завершена.');
      void vscode.window.showInformationMessage('Реестр создан. После изменения подключений перезагрузите страницу приложения.');
      if (typeof config.name === 'string' && /^[A-Z][A-Za-z0-9]*$/.test(config.name)) {
        const page = vscode.Uri.file(path.join(projectRoot, project.settings.paths.views, config.name, config.name + '.jsx'));
        try {
          const pageDocument = await vscode.workspace.openTextDocument(page);
          await vscode.window.showTextDocument(pageDocument, { preview: false });
        } catch (error) {
          output.appendLine(`Не удалось открыть страницу: ${error.message}`);
        }
      }
      return 'created';
    } catch (error) {
      if (error instanceof CancelledError) {
        output.appendLine('\nПредварительный просмотр отменён.');
        return 'cancelled';
      }
      output.appendLine(`\nОшибка: ${error.message}`);
      output.show(true);
      void vscode.window.showErrorMessage(`Extension: ${error.message}`);
      return 'failed';
    } finally {
      running = false;
    }
  };
}

module.exports = { createRegistryCommand };
