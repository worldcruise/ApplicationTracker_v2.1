import assert from 'node:assert/strict';
import vm from 'node:vm';
import test from 'node:test';
import { Window } from 'happy-dom';
import { providerTabState } from '#runtime/ai-apply/src/ai-tabs.mjs';
import { providerContext } from './helpers/provider-fixture.mjs';

async function fixture(t) {
  const window = new Window({ url: 'https://chatgpt.com/c/previous' });
  t.after(() => window.happyDOM.abort());
  window.HTMLElement.prototype.getClientRects = () => [{ width: 100, height: 20 }];
  const { document } = window;
  Object.defineProperty(document, 'readyState', { value: 'complete' });
  document.body.innerHTML = `
    <main><article data-message-author-role="assistant">Old answer</article></main>
    <form><textarea id="prompt-textarea"></textarea></form>`;
  const context = await providerContext(window, 'chatgpt');
  return {
    document,
    inspect(allowDraft = false) {
      return vm.runInContext(`(${providerTabState})('chatgpt', 'https://chatgpt.com', ${allowDraft})`, context);
    },
  };
}

test('an idle composer is eligible even when the transcript has an older attachment', async t => {
  const { document, inspect } = await fixture(t);
  document.querySelector('article').insertAdjacentHTML('beforeend', '<div data-file-id="old-file">old.pdf</div>');
  assert.equal(inspect().ready, true);
});

test('an unsent draft makes a ChatGPT tab unavailable unless the caller allows draft replacement', async t => {
  const { document, inspect } = await fixture(t);
  const editor = document.querySelector('textarea');
  editor.value = 'My unfinished message';
  assert.equal(inspect().ready, false);
  assert.equal(inspect().hasDraft, true);
  assert.equal(inspect(true).ready, true);
  assert.equal(editor.value, 'My unfinished message');
});

test('composer attachments and active responses make a ChatGPT tab unavailable', async t => {
  const { document, inspect } = await fixture(t);
  const form = document.querySelector('form');
  form.insertAdjacentHTML('beforeend', '<div data-testid="attachment-preview">resume.pdf</div>');
  assert.equal(inspect(true).hasAttachments, true);
  assert.equal(inspect(true).ready, false);
  form.lastElementChild.remove();
  form.insertAdjacentHTML('beforeend', '<button data-testid="stop-button">Stop</button>');
  assert.equal(inspect(true).busy, true);
  assert.equal(inspect(true).ready, false);
});
