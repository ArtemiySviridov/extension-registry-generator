const vscode = require('vscode');
const { createRegistryCommand } = require('./command.cjs');
const { createConfigWizard } = require('./wizard.cjs');

function activate(context) {
  const output = vscode.window.createOutputChannel('Extension Registry Generator');
  const documents = new Map();
  let sequence = 0;
  const provider = vscode.workspace.registerTextDocumentContentProvider('extension-registry-preview', {
    provideTextDocumentContent: (uri) => documents.get(uri.toString()) ?? '',
  });
  const preview = {
    async show(text) {
      const uri = vscode.Uri.from({ scheme: 'extension-registry-preview', path: `/План реестра ${++sequence}.txt` });
      documents.set(uri.toString(), text);
      const document = await vscode.workspace.openTextDocument(uri);
      await vscode.window.showTextDocument(document, { preview: true });
    },
  };
  context.subscriptions.push(
    output,
    provider,
    vscode.workspace.onDidCloseTextDocument((document) => documents.delete(document.uri.toString())),
    { dispose: () => documents.clear() },
    vscode.commands.registerCommand('extensionRegistryGenerator.create', createRegistryCommand(vscode, output, preview)),
    vscode.commands.registerCommand('extensionRegistryGenerator.newConfig', createConfigWizard(vscode, output)),
  );
}

module.exports = { activate };
