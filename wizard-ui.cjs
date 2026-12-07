// UI returns values; navigation is handled by runSteps, not by individual questions.
class WizardAction extends Error {
  constructor(action) {
    super(action);
    this.action = action;
  }
}

const back = () => { throw new WizardAction('back'); };

function showQuestion(vscode, items, options) {
  return new Promise((resolve, reject) => {
    const picker = items !== undefined;
    const input = picker ? vscode.window.createQuickPick() : vscode.window.createInputBox();
    const subscriptions = [];
    let finished = false;
    const finish = (error, value) => {
      if (finished) return;
      finished = true;
      subscriptions.forEach((subscription) => subscription.dispose());
      input.dispose();
      if (error) reject(error);
      else resolve(value);
    };
    input.title = options.title;
    input.placeholder = options.placeHolder ?? '';
    input.ignoreFocusOut = true;
    input.step = options.step;
    input.totalSteps = options.totalSteps;
    input.buttons = options.canGoBack === false ? [] : [vscode.QuickInputButtons.Back];

    if (picker) {
      input.canSelectMany = Boolean(options.canPickMany);
      input.matchOnDescription = true;
      input.matchOnDetail = true;
      input.items = items;
      if (input.canSelectMany) {
        input.selectedItems = items.filter((item) => item.picked);
      } else if (options.activeItem) {
        input.activeItems = [options.activeItem];
      }
      subscriptions.push(input.onDidChangeSelection((selected) => options.onSelection?.([...selected])));
    } else {
      input.prompt = options.prompt;
      input.value = options.value ?? '';
      subscriptions.push(input.onDidChangeValue((value) => {
        options.onChange?.(value);
        input.validationMessage = options.validateInput?.(value);
      }));
    }

    subscriptions.push(
      input.onDidAccept(() => {
        try {
          const value = picker
            ? input.canSelectMany ? [...input.selectedItems] : input.selectedItems[0] ?? input.activeItems[0]
            : input.value;
          if (picker && value === undefined) return;
          const error = (picker ? options.validateSelection : options.validateInput)?.(value);
          if (error) {
            if (picker) input.placeholder = error;
            else input.validationMessage = error;
            return;
          }
          finish(null, value);
        } catch (error) { finish(error); }
      }),
      input.onDidTriggerButton((button) => {
        if (button === vscode.QuickInputButtons.Back) finish(new WizardAction('back'));
      }),
      input.onDidHide(() => finish(new WizardAction('cancel'))),
    );
    input.show();
  });
}

const inputStep = (vscode, options) => showQuestion(vscode, undefined, options);
const pickStep = (vscode, items, options) => showQuestion(vscode, items, options);

async function runSteps(steps, { backAtStart = false } = {}) {
  let index = 0;
  const history = [];
  while (index < steps.length) {
    try {
      const result = await steps[index]();
      if (result !== 'repeat') {
        if (result !== 'skip') history.push(index);
        index += 1;
      }
    } catch (error) {
      if (!(error instanceof WizardAction) || error.action !== 'back') throw error;
      if (!history.length && backAtStart) return false;
      index = history.pop() ?? 0;
    }
  }
  return true;
}

module.exports = { WizardAction, back, inputStep, pickStep, runSteps };
