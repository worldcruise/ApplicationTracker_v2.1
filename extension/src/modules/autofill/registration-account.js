// This is the storage key and shape used by the original account settings.
export const REGISTRATION_ACCOUNT_KEY = 'autofillAccount';

export function registrationAccount(value) {
  return {
    useProfileEmail: typeof value?.useProfileEmail === 'boolean' ? value.useProfileEmail : !value?.accountEmail,
    accountEmail: typeof value?.accountEmail === 'string' ? value.accountEmail.trim() : '',
    accountPassword: typeof value?.accountPassword === 'string' ? value.accountPassword : '',
  };
}
