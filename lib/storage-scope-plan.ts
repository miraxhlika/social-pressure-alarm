/** The name supabase-js itself gives the saved session. Any other name would sign everyone out. */
export function getAuthStorageKey(supabaseUrl: string) {
  return `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;
}

/**
 * Whose session is saved on this phone, also when it has expired and cannot be renewed offline.
 * Supabase removes the saved session on sign-out and when the server refuses to renew it.
 */
export function readSavedSessionUserId(savedSession: string | null) {
  try {
    const userId: unknown = JSON.parse(savedSession ?? 'null')?.user?.id;
    return typeof userId === 'string' && userId ? userId : null;
  } catch {
    return null;
  }
}
