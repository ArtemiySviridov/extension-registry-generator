const { stat } = require('node:fs/promises');
const path = require('node:path');

const GENERATOR_PATH = path.join(__dirname, 'dist', 'generator.cjs');
const PROJECT_FILES = [
  'src/shared/routesNames.ts',
  'src/shared/routes.ts',
  'src/services/index.js',
  'src/storage/provider-slices/providerSlices.ts',
];

async function selectProject(vscode, requestedRoot) {
  if (!vscode.workspace.isTrusted) throw new Error('Команда доступна только в доверенной рабочей папке.');
  try {
    if (!(await stat(GENERATOR_PATH)).isFile()) throw new Error('Missing generator');
  } catch {
    throw new Error('В расширении нет встроенного генератора. Переустановите VSIX или выполните npm run build в исходниках расширения.');
  }
  const projects = [];
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    if (folder.uri.scheme !== 'file') continue;
    try {
      const files = await Promise.all(PROJECT_FILES.map((file) => stat(path.join(folder.uri.fsPath, file))));
      if (files.every((file) => file.isFile())) projects.push({ folder, cliPath: GENERATOR_PATH });
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  if (!projects.length) throw new Error('Откройте корень целевого проекта с routesNames.ts, routes.ts, services/index.js и providerSlices.ts в src.');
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
