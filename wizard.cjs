const { writeFile } = require('node:fs/promises');
const path = require('node:path');
const { selectProject } = require('./workspace.cjs');
const { runCli: defaultRunCli, CancelledError } = require('./runner.cjs');
const { createApiSteps, apiConfig } = require('./api-wizard.cjs');
const { inputStep, pickStep, runSteps, WizardAction } = require('./wizard-ui.cjs');

const nameError = (value) => /^[A-Z][A-Za-z0-9]*$/.test(value)
  ? undefined : 'Используйте латиницу, начните с заглавной буквы: MeasurementRegistry. Пробелы и дефисы не нужны.';
const routeError = (value) => /^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(value)
  ? undefined : 'Введите путь вида /refs/normative/measurement-registry. Без http://, # и завершающего /.';

function createConfigWizard(vscode, output, runCli = defaultRunCli) {
  let running = false;
  return async () => {
    if (running) {
      void vscode.window.showInformationMessage('Мастер конфигурации уже открыт.');
      return;
    }
    running = true;
    try {
      const project = await selectProject(vscode);

      if (!project) return;

      const projectRoot = project.folder.uri.fsPath;
      const nodePath = vscode.workspace
        .getConfiguration('extensionRegistryGenerator', project.folder.uri)
        .get('nodePath', 'node');

      if (typeof nodePath !== 'string' || !nodePath.trim()) throw new Error('Укажите команду Node.js в настройке Node Path.');

      const result = await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: 'Extension: чтение разделов справочников',
        cancellable: true,
      }, (_progress, token) => runCli({
        nodePath,
        cliPath: project.cliPath,
        projectRoot,
        mode: 'sections',
        token,
      }));

      const sections = JSON.parse(result.stdout);

      if (!Array.isArray(sections) || !sections.length) {
        throw new Error('Не найдены разделы справочников с RefsPage и массивом props.items.');
      }

      for (const section of sections) {
        if (!section ||
          typeof section.title !== 'string' ||
          typeof section.routeName !== 'string' ||
          !/^[A-Z][A-Z0-9_]*$/.test(section.routeName) ||
          typeof section.path !== 'string' ||
          routeError(section.path)) {
            throw new Error('CLI вернул некорректный список разделов. Обновите генератор проекта.');
          }
      }

      const state = {
        answers: {
          name: '', title: '', parent: undefined, route: '', swaggerUrl: '',
          methods: {}, columns: undefined, fields: undefined,
        },
        drafts: {},
        metadata: undefined,
        metadataUrl: undefined,
      };
      const { answers, drafts } = state;
      const slug = () => answers.name.replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
      const askText = async (key, options) => {
        answers[key] = await inputStep(vscode, {
          ...options, totalSteps: 13, value: drafts[key] ?? answers[key],
          onChange: (value) => { drafts[key] = value; },
        });
      };
      const steps = [
        () => askText('name', {
          step: 1, canGoBack: false, title: '1. Имя компонента в коде',
          prompt: 'Латиницей, с заглавной буквы. Из имени получатся файлы.',
          placeHolder: 'MeasurementRegistry', validateInput: nameError,
        }),
        () => askText('title', {
          step: 2, title: '2. Название страницы для пользователя',
          prompt: 'Название страницы и ссылки в меню.', placeHolder: 'Средства измерений',
          validateInput: (value) => value.trim() ? undefined : 'Введите название страницы.',
        }),
        async () => {
          const items = sections.map((section) => ({
            label: section.title, description: section.path,
            detail: 'Ссылка на новую страницу появится в разделе «' + section.title + '»', section,
          }));
          const selected = await pickStep(vscode, items, {
            step: 3, totalSteps: 13, title: '3. Раздел меню для новой страницы',
            placeHolder: 'Выберите, где появится ссылка',
            activeItem: items.find((item) => item.section.routeName === (drafts.parent ?? answers.parent?.routeName)),
            onSelection: ([item]) => { if (item) drafts.parent = item.section.routeName; },
          });
          answers.parent = selected.section;
        },
        async () => {
          const suggestion = answers.parent.path + '/' + slug();
          // Recompute automatic addresses; preserve addresses edited by the user.
          if (drafts.route === undefined || drafts.route === state.routeSuggestion) drafts.route = suggestion;
          state.routeSuggestion = suggestion;
          await askText('route', {
            step: 4, title: '4. Адрес страницы внутри приложения',
            prompt: 'Путь без домена, # и завершающего /. Можно оставить предложенный.', validateInput: routeError,
          });
        },
        ...createApiSteps(vscode, async (swaggerUrl) => {
          const result = await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification, title: 'Extension: чтение Swagger', cancellable: true,
          }, (_progress, token) => runCli({
            nodePath, cliPath: project.cliPath, projectRoot, mode: 'swagger', swaggerUrl, token,
          }));
          return JSON.parse(result.stdout);
        }, state),
        async () => {
          await pickStep(vscode, [{ label: 'Сохранить JSON', description: 'Выбрать файл для настроек' }], {
            step: 13, totalSteps: 13, title: '13. Сохранение настроек',
            placeHolder: 'Enter — сохранить. «Назад» — изменить настройки.',
          });
          const draft = {
            name: answers.name, title: answers.title.trim(), route: answers.route,
            routeName: answers.parent.routeName + '_' + answers.name.toUpperCase(),
            parentRouteName: answers.parent.routeName,
            ...apiConfig(answers),
          };
          const content = JSON.stringify(draft, null, 2) + '\n';
          while (true) {
            const target = await vscode.window.showSaveDialog({
              title: 'Сохранить настройки реестра в JSON', saveLabel: 'Сохранить настройки',
              defaultUri: vscode.Uri.file(path.join(projectRoot, 'registry.' + slug() + '.config.json')),
              filters: { 'Настройки реестра (JSON)': ['json'] },
            });
            // Native save dialogs have no Back button. Keep the wizard alive on cancel.
            if (!target) return 'repeat';
            if (target.scheme !== 'file') throw new Error('Выберите локальный путь для JSON-конфига.');
            const normalize = (file) => process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);
            const dirty = vscode.workspace.textDocuments.some((document) => document.isDirty &&
              ['file', 'untitled'].includes(document.uri.scheme) && normalize(document.uri.fsPath) === normalize(target.fsPath));
            if (dirty) throw new Error('По этому пути есть несохранённый документ. Сохраните его или выберите другое имя.');
            try {
              await writeFile(target.fsPath, content, { encoding: 'utf8', flag: 'wx' });
            } catch (error) {
              if (error.code !== 'EEXIST') throw error;
              const retry = await vscode.window.showErrorMessage('Файл уже существует и не будет перезаписан.', 'Выбрать другое имя');
              if (retry === 'Выбрать другое имя') continue;
              return 'repeat';
            }
            output.appendLine(`Сохранён конфиг: ${target.fsPath}`);
            const document = await vscode.workspace.openTextDocument(target);
            await vscode.window.showTextDocument(document, { preview: false });
            void vscode.window.showInformationMessage('Настройки сохранены. Выполните «Extension: Создать реестр» и выберите этот JSON-файл.');
            return;
          }
        },
      ];
      await runSteps(steps);
    } catch (error) {
      if (error instanceof CancelledError || (error instanceof WizardAction && error.action === 'cancel')) return;
      output.appendLine(`Ошибка мастера: ${error.message}`);
      output.show(true);
      void vscode.window.showErrorMessage(`Extension: ${error.message}`);
    } finally {
      running = false;
    }
  };
}

module.exports = { createConfigWizard };
