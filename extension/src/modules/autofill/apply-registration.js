import {speedyRuleForUrl} from '../submission-tracking/speedy-submission-rules.js';

// Password reveal buttons can change the input type to text. Keep the same
// fields out of scans, answer storage and AI question batches in both states.
export function isPasswordField(node) {
  if (node.tagName !== 'INPUT') return false;
  return node.type === 'password' || /(?:^|\s)(?:current|new)-password(?:\s|$)/i.test(node.autocomplete)
    || [node.id, node.name, node.getAttribute('data-automation-id')].some(id => /password|passphrase/i.test(id || ''));
}

const emailInput = 'input[type="email"],input[autocomplete~="username"],input[autocomplete~="email"],input[data-automation-id="email"],input[id="Email" i]';
const confirmEmailInput = 'input[id*="confirmEmail" i],input[name*="confirmEmail" i],input[data-automation-id="verifyEmail"]';
const confirmPasswordInput = 'input[data-automation-id="verifyPassword"],input[id*="confirmPassword" i],input[name*="confirmPassword" i],input[id*="verifyPassword" i]';
const passwordInput = 'input[type="password"],input[data-automation-id="password"],input[id="Password" i],input[autocomplete~="new-password"]';

function registrationFields(document, visible) {
  if (document.location.protocol !== 'https:') return null;
  const provider = speedyRuleForUrl(document.location.href)?.id;
  const inputs = scope => {
    const shown = node => node.type !== 'hidden' && !node.closest('[inert]') && visible(node);
    const find = (selector, exclude) => [...scope.querySelectorAll(selector)].find(node => node !== exclude && shown(node));
    const passwords = [...scope.querySelectorAll(passwordInput)].filter(shown);
    if (passwords.some(node => node.autocomplete.split(/\s+/).includes('current-password'))) return null;
    const confirmPassword = find(confirmPasswordInput) || (passwords.length === 2 ? passwords[1] : null);
    const confirmEmail = find(confirmEmailInput);
    const password = find(passwordInput, confirmPassword), email = find(emailInput, confirmEmail);
    return email && password && {email, confirmEmail, password, confirmPassword};
  };
  if (provider === 'ultipro') {
    const form = document.querySelector('form#register_form,form[action$="/Account/Register" i]');
    return form && inputs(form);
  }
  if (provider === 'workday') {
    if (/\/(?:reset|forgot|change)[-_]?password\b/i.test(document.location.pathname)) return null;
    for (const marker of document.querySelectorAll('[data-automation-id="createAccountSubmitButton"],input[data-automation-id="verifyPassword"]')) {
      if (!visible(marker, true)) continue;
      const container = marker.closest('form,[role="dialog"],[role="form"]');
      // Some Workday layouts render a modal without a semantic form. Use
      // the closest ancestor containing this registration's controls.
      for (let scope = marker.parentElement; scope; scope = scope.parentElement) {
        const fields = inputs(scope);
        if (fields && !scope.querySelector('[data-automation-id="resetPasswordButton"]') &&
            (fields.confirmPassword === marker || marker.dataset.automationId === 'createAccountSubmitButton' && (container || fields.confirmPassword))) return fields;
        if (scope === container) break;
      }
    }
  }
  return null;
}

export async function fillRegistration(document, {readAccount, profileEmail, visible, writeValue, check, emailEdit}) {
  if (!registrationFields(document, visible)) return;
  const account = await readAccount();
  check();
  let fields = registrationFields(document, visible);
  if (!fields) return;
  function fill(name, value, overwrite = false) {
    check();
    const node = fields?.[name];
    if (value && node?.isConnected && !node.readOnly && visible(node) && (overwrite || !node.value) && node.value !== value) {
      writeValue(node, value);
      fields = registrationFields(document, visible);
    }
  }
  const editedEmail = emailEdit(fields.email);
  fill('email', editedEmail || (account.useProfileEmail ? profileEmail : account.accountEmail), !!editedEmail);
  if (fields?.confirmEmail) {
    const editedConfirm = emailEdit(fields.confirmEmail);
    fill('confirmEmail', editedConfirm || fields.email.value, !!editedConfirm);
  }
  fill('password', account.accountPassword);
  if (fields?.confirmPassword) fill('confirmPassword', fields.password.value);
  return new Set([fields?.email, fields?.confirmEmail]);
}
