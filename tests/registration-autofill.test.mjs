import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { createApplyForm } from '#runtime/studio/dock-apply-form.js';

const registration = `
  <form>
    <label>Email <input type="email" data-automation-id="email"></label>
    <label>Password <input type="password" data-automation-id="password"></label>
    <label>Confirm password <input type="password" data-automation-id="verifyPassword"></label>
    <button type="submit" data-automation-id="createAccountSubmitButton">Create account</button>
  </form>`;

function fixture(t, url, markup = registration) {
  const page = new Window({ url });
  t.after(() => page.happyDOM.abort());
  page.document.body.innerHTML = markup;
  const account = { useProfileEmail: true, accountPassword: 'registration-fixture-password' };
  let reads = 0;
  const form = createApplyForm(page.document, { readRegistrationAccount: async () => { reads++; return account; } });
  const runId = 'registration';
  const profile = { contactData: { email: 'profile@example.test' } };
  return {
    form, account, document: page.document, reads: () => reads,
    async fill() {
      await form.request({ action: 'bind', runId });
      return form.request({ action: 'fill', runId, profile });
    },
  };
}

test('Workday registration fills the profile email and keeps passwords out of form review', async t => {
  const app = fixture(t, 'https://example.myworkdayjobs.com/en-US/jobs/apply');
  const result = await app.fill();
  assert.equal(app.reads(), 1);
  assert.equal(app.document.querySelector('[type=email]').value, 'profile@example.test');
  for (const password of app.document.querySelectorAll('[type=password]')) {
    assert.equal(password.value, app.account.accountPassword);
    password.type = 'text';
  }
  assert.deepEqual(result.fields.map(field => field.answer), ['profile@example.test']);
  assert.deepEqual(app.form.scan().fields.map(field => field.answer), ['profile@example.test']);
});

test('registration credentials stay out of login forms and unrecognized employer pages', async t => {
  const apps = [
    fixture(t, 'https://example.test/apply'),
    fixture(t, 'https://example.myworkdayjobs.com/en-US/jobs/apply',
      registration.replace('data-automation-id="password"', 'autocomplete="current-password"')),
  ];
  for (const app of apps) {
    await app.fill();
    assert.equal(app.reads(), 0);
    assert.ok([...app.document.querySelectorAll('[type=password]')].every(field => !field.value));
  }
});
