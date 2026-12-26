/** What `getSocialAuthRedirectUrl` makes, with or without the extra slash. */
const SIGN_IN_RETURN_URL = /^socialpressurealarm:\/\/\/?account[?#]/;

/**
 * On Android the browser hands a Google sign-in back through this link, which would also open the You tab.
 * During setup that is not a screen someone can be on yet, so they would be sent back to the first page
 * while sign-in is still finishing. The sign-in itself reads the link separately.
 */
async function stayInSetup(path: string) {
  try {
    const { readOnboardingState } = await import('@/lib/onboarding');
    return (await readOnboardingState()).status === 'active' ? null : path;
  } catch {
    return path;
  }
}

// Not async itself: a promise here would delay the first screen of every launch.
export function redirectSystemPath({ initial, path }: { initial: boolean; path: string }) {
  return !initial && SIGN_IN_RETURN_URL.test(path) ? stayInSetup(path) : path;
}
