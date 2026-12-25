export const PAT_STORAGE_KEY = 'awesomeue_gh_pat';
const HIDE_PAT_KEY = 'awesomeue_hide_pat';

export type TokenStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function safeGet(storage: TokenStorage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function isAdminTokenHidden(storage: TokenStorage): boolean {
  return safeGet(storage, HIDE_PAT_KEY) === '1';
}

export function hasSavedAdminToken(storage: TokenStorage): boolean {
  return Boolean(safeGet(storage, PAT_STORAGE_KEY));
}

export function readAdminToken(storage: TokenStorage): string | null {
  if (isAdminTokenHidden(storage)) return null;
  return safeGet(storage, PAT_STORAGE_KEY) || null;
}

export function saveAdminToken(storage: TokenStorage, token: string): void {
  storage.setItem(PAT_STORAGE_KEY, token);
}

export function clearAdminToken(storage: TokenStorage): void {
  storage.removeItem(PAT_STORAGE_KEY);
}

export function setAdminTokenHidden(storage: TokenStorage, hidden: boolean): void {
  if (hidden) storage.setItem(HIDE_PAT_KEY, '1');
  else storage.removeItem(HIDE_PAT_KEY);
}
