// Drive the real wizard-ui event handlers with scripted user answers.
function installQuickInput(vscode) {
  const controls = [];
  vscode.QuickInputButtons = { Back: { tooltip: 'Back' } };
  vscode.quickInputs = controls;
  const create = (picker) => {
    const listeners = new Map();
    const emit = (event, value) => [...(listeners.get(event) ?? [])].forEach((fn) => fn(value));
    const control = {
      value: '', items: [], selectedItems: [], activeItems: [], disposed: false,
      dispose() { this.disposed = true; emit('onDidHide'); },
      hide() { emit('onDidHide'); },
      show() {
        controls.push(this);
        queueMicrotask(async () => {
          const options = { ...this, placeHolder: this.placeholder, canPickMany: this.canSelectMany };
          const answer = picker
            ? await vscode.window.showQuickPick(this.items, options)
            : await vscode.window.showInputBox(options);
          if (answer === undefined || answer?.navigate === 'cancel') {
            emit('onDidHide');
            return;
          }
          if (answer?.navigate === 'back') {
            if (picker && answer.selected) {
              this.selectedItems = answer.selected;
              emit('onDidChangeSelection', this.selectedItems);
            } else if (!picker && answer.value !== undefined) {
              this.value = answer.value;
              emit('onDidChangeValue', this.value);
            }
            emit('onDidTriggerButton', vscode.QuickInputButtons.Back);
            return;
          }
          if (picker) {
            this.selectedItems = this.canSelectMany ? answer : [answer];
            this.activeItems = this.selectedItems;
            emit('onDidChangeSelection', this.selectedItems);
          } else {
            this.value = answer;
            emit('onDidChangeValue', answer);
          }
          emit('onDidAccept');
          // Invalid input remains open in VS Code; the scripted user presses Escape.
          if (!this.disposed) emit('onDidHide');
        });
      },
    };
    for (const event of ['onDidAccept', 'onDidChangeValue', 'onDidChangeSelection', 'onDidTriggerButton', 'onDidHide']) {
      control[event] = (fn) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(fn);
        return { dispose() { listeners.get(event).delete(fn); } };
      };
    }
    return control;
  };
  vscode.window.createInputBox = () => create(false);
  vscode.window.createQuickPick = () => create(true);
  return vscode;
}

module.exports = { installQuickInput };
