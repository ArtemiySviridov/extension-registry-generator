const test = require('node:test');
const assert = require('node:assert/strict');
const { inputStep, pickStep, runSteps, WizardAction, back } = require('../wizard-ui.cjs');

function nativeUi() {
  const listeners = new Map();
  const emit = (event, value) => [...(listeners.get(event) ?? [])].forEach((fn) => fn(value));
  const control = {
    value: '', selectedItems: [], activeItems: [], disposed: false,
    show() {},
    dispose() { this.disposed = true; emit('onDidHide'); },
  };
  for (const event of ['onDidAccept', 'onDidChangeValue', 'onDidChangeSelection', 'onDidTriggerButton', 'onDidHide']) {
    control[event] = (fn) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return { dispose() { listeners.get(event).delete(fn); } };
    };
  }
  const vscode = { QuickInputButtons: { Back: {} }, window: {
    createInputBox: () => control, createQuickPick: () => control,
  } };
  return { vscode, control, emit, listenerCount: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0) };
}

test('InputBox ждёт корректный Enter и освобождает обработчики, закрытие не превращает ответ в отмену', async () => {
  const ui = nativeUi();
  const pending = inputStep(ui.vscode, { canGoBack: false, validateInput: (value) => value.trim() ? undefined : 'Пусто' });
  assert.deepEqual(ui.control.buttons, []);
  ui.emit('onDidAccept');
  assert.equal(ui.control.validationMessage, 'Пусто');
  assert.equal(ui.control.disposed, false);
  ui.control.value = 'Название';
  ui.emit('onDidChangeValue', 'Название');
  assert.equal(ui.control.validationMessage, undefined);
  ui.emit('onDidAccept');
  assert.equal(await pending, 'Название');
  assert.equal(ui.listenerCount(), 0);
  assert.equal(ui.control.disposed, true);
});

test('Кнопка Назад сохраняет черновик, Escape возвращает отдельное действие отмены', async () => {
  const ui = nativeUi();
  let draft;
  const pending = inputStep(ui.vscode, { onChange: (value) => { draft = value; } });
  ui.emit('onDidChangeValue', 'Незавершённое название');
  ui.emit('onDidTriggerButton', ui.vscode.QuickInputButtons.Back);
  await assert.rejects(pending, (error) => error instanceof WizardAction && error.action === 'back');
  assert.equal(draft, 'Незавершённое название');
  assert.equal(ui.listenerCount(), 0);
  const cancelled = inputStep(ui.vscode, {});
  ui.emit('onDidHide');
  await assert.rejects(cancelled, (error) => error.action === 'cancel');
});

test('QuickPick восстанавливает отметки, удерживает недопустимый выбор и сохраняет его перед возвратом', async () => {
  const ui = nativeUi();
  const items = [{ label: 'A', picked: true }, { label: 'B' }];
  let selected;
  const pending = pickStep(ui.vscode, items, {
    canPickMany: true, onSelection: (value) => { selected = value; },
    validateSelection: (value) => value.length ? undefined : 'Нужно поле',
  });
  assert.deepEqual(ui.control.selectedItems, [items[0]]);
  ui.control.selectedItems = [];
  ui.emit('onDidAccept');
  assert.equal(ui.control.placeholder, 'Нужно поле');
  assert.equal(ui.control.disposed, false);
  ui.emit('onDidChangeSelection', [items[1]]);
  ui.emit('onDidTriggerButton', ui.vscode.QuickInputButtons.Back);
  await assert.rejects(pending, (error) => error.action === 'back');
  assert.deepEqual(selected, [items[1]]);
  assert.equal(ui.listenerCount(), 0);
});

test('Контроллер возвращается ровно на один шаг; вложенный возврат может выйти к родителю', async () => {
  const visited = [];
  let first = true;
  await runSteps([
    async () => { visited.push(0); },
    async () => { visited.push(1); if (first) { first = false; back(); } },
  ]);
  assert.deepEqual(visited, [0, 1, 0, 1]);
  assert.equal(await runSteps([async () => back()], { backAtStart: true }), false);
});

test('Назад проходит через пропущенные шаги к последнему показанному вопросу', async () => {
  const visited = [];
  let first = true;
  await runSteps([
    async () => { visited.push(0); },
    async () => { visited.push(1); return 'skip'; },
    async () => { visited.push(2); return 'skip'; },
    async () => { visited.push(3); if (first) { first = false; back(); } },
  ]);
  assert.deepEqual(visited, [0, 1, 2, 3, 0, 1, 2, 3]);
  assert.equal(await runSteps([async () => 'skip', async () => back()], { backAtStart: true }), false);
});
