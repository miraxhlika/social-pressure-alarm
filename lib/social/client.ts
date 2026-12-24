import 'react-native-url-polyfill/auto';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, Session, SupabaseClient } from '@supabase/supabase-js';

import { getSocialConfig } from '@/lib/social/config';
import { waitAtMost, withTimeLimit } from '@/lib/social/connection-plan';
import { getAuthStorageKey, readSavedSessionUserId } from '@/lib/storage-scope-plan';

/** Room for a cold connection on a very slow link, without leaving a check-in waiting much longer. */
const REQUEST_TIME_LIMIT_MS = 6_000;
const SYNC_SESSION_TIME_LIMIT_MS = 4_000;

let supabaseClient: SupabaseClient | null | undefined;

export function getSupabaseClient() {
  if (supabaseClient !== undefined) {
    return supabaseClient;
  }

  const config = getSocialConfig();

  if (!config) {
    supabaseClient = null;
    return supabaseClient;
  }

  supabaseClient = createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: {
      storage: AsyncStorage,
      storageKey: getAuthStorageKey(config.supabaseUrl),
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
    global: {
      fetch: withTimeLimit((input, init) => fetch(input, init), REQUEST_TIME_LIMIT_MS),
      headers: {
        'x-application-name': 'social-pressure-alarm',
      },
    },
  });

  return supabaseClient;
}

export async function getSocialSession(): Promise<Session | null> {
  const client = getSupabaseClient();

  if (!client) {
    return null;
  }

  const { data, error } = await client.auth.getSession();

  if (error) {
    throw error;
  }

  return data.session;
}

/** For syncing that a check-in waits on: offline, an expired session is retried for about 25 seconds. */
export async function getSocialSessionForSync() {
  return waitAtMost(getSocialSession(), SYNC_SESSION_TIME_LIMIT_MS);
}

/** Answers from this phone alone, so it is the same with and without a connection. */
export async function readSavedSocialUserId() {
  const config = getSocialConfig();
  return config
    ? readSavedSessionUserId(await AsyncStorage.getItem(getAuthStorageKey(config.supabaseUrl)))
    : null;
}
