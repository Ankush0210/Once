// The emulator's simulated Google identity for an email. The seed and the app's local sign-in must agree on it:
// two different subs for one email are two accounts, and the second is refused with auth/email-already-in-use.
export const localGoogleSub = (email: string): string => `local-${email.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
