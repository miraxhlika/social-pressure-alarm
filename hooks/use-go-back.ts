import { Href, useRouter } from 'expo-router';
import { useCallback } from 'react';

/**
 * Back that always goes somewhere. A screen opened from a notification, a deep link or a
 * `router.replace` sits at the root of the stack, where a bare `router.back()` does nothing.
 */
export function useGoBack(fallback: Href = '/') {
  const router = useRouter();

  return useCallback(() => {
    if (router.canGoBack()) {
      router.back();
      return;
    }

    router.replace(fallback);
  }, [fallback, router]);
}
