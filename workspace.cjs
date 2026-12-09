const { stat } = require('node:fs/promises');
const path = require('node:path');
const { readProjectSettings } = require('./project-settings.cjs');
const { projectFiles } = require('./project-layout.cjs');

const GENERATOR_PATH = path.join(__dirname, 'dist', 'generator.cjs');

async function selectProject(vscode, requestedRoot) {
  if (!vscode.workspace.isTrusted) throw new Error('Команда доступна только в доверенной рабочей папке.');
  try {
    if (!(await stat(GENERATOR_PATH)).isFile()) throw new Error('Missing generator');
  } catch {
    throw new Error('В расширении нет встроенного генератора. Переустановите VSIX или выполните npm run build в исходниках расширения.');
  }
  const projects = [];
  const errors = [];
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    if (folder.uri.scheme !== 'file') continue;
    try {
      const settings = await readProjectSettings(folder.uri.fsPath);
      const files = await Promise.all(projectFiles(settings.paths).map((file) => stat(path.join(folder.uri.fsPath, file))));
      if (files.every((file) => file.isFile())) projects.push({ folder, cliPath: GENERATOR_PATH, settings });
    } catch (error) {
      if (error.code !== 'ENOENT') {
        if (requestedRoot === folder.uri.fsPath) throw error;
        errors.push(`${folder.name}: ${error.message}`);
      }
    }
  }
  if (!projects.length) throw new Error(errors.length ? errors.join('\n') : 'Откройте корень целевого проекта с routesNames.ts, routes.ts, services/index.js и providerSlices.ts в src или настройте paths в registry-generator.config.json.');
  if (requestedRoot) {
    const project = projects.find((item) => item.folder.uri.fsPath === requestedRoot);
    if (!project) throw new Error('Проект формы больше не открыт в рабочей папке. Откройте форму заново.');
    return project;
  }
  if (projects.length === 1) return projects[0];
  return (await vscode.window.showQuickPick(
    projects.map((item) => ({ label: item.folder.name, description: item.folder.uri.fsPath, project: item })),
    { placeHolder: 'Выберите проект для создания реестра' },
  ))?.project;
}

module.exports = { selectProject, GENERATOR_PATH };
