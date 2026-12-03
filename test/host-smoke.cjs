const assert = require('node:assert/strict');
const vscode = require('vscode');
const { writeFile } = require('node:fs/promises');

async function run() {
  const extension = vscode.extensions.getExtension('extension-local.extension-registry-generator');
  assert.ok(extension, 'Расширение найдено в Extension Host');
  await extension.activate();
  assert.equal(extension.isActive, true);
  assert.ok((await vscode.commands.getCommands(true)).includes('extensionRegistryGenerator.create'));
  assert.ok((await vscode.commands.getCommands(true)).includes('extensionRegistryGenerator.newConfig'));
  const uri = vscode.Uri.from({ scheme: 'extension-registry-preview', path: '/host-smoke.txt' });
  const document = await vscode.workspace.openTextDocument(uri);
  assert.equal(document.uri.scheme, 'extension-registry-preview');
  assert.equal(document.getText(), '');
  const result = 'PASS: extension activation, command registration, virtual preview provider';
  console.log(result);
  if (process.env.EXTENSION_TEST_RESULT) {
    await writeFile(process.env.EXTENSION_TEST_RESULT, result);
  }
}

module.exports = { run };
