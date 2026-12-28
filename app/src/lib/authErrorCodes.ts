export const AUTH_ERROR_MESSAGES = {
  cancelled: 'Sign-in was cancelled.',
  expired: 'Sign-in session expired. Please try again.',
  issuer_mismatch: 'Sign-in could not be verified. Please try again.',
  lookup_failed: 'Could not find that ATProto handle or PDS. Please check it and try again.',
  failed: 'Sign-in failed. Please try again.',
} as const satisfies Record<string, string>;

export type AuthErrorCode = keyof typeof AUTH_ERROR_MESSAGES;

export const DEFAULT_AUTH_ERROR_MESSAGE = AUTH_ERROR_MESSAGES.failed;
