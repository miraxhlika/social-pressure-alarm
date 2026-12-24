import AsyncStorage from '@react-native-async-storage/async-storage';

import { readDeviceStorageValue, writeDeviceStorageValue } from '@/lib/storage';

/** Belongs to the phone, so deleting an account leaves it. */
const NEW_USER_SINCE_KEY = 'social-pressure-alarm/new-user-since';
const AUTH_TOKEN_KEY = /^sb-.+-auth-token$/;

export async function readNewUserSince() {
  return readDeviceStorageValue(NEW_USER_SINCE_KEY);
}

/** Keeps the first date, however often it is called. */
export async function markNewUserSince() {
  if ((await readNewUserSince()) === null) {
    await writeDeviceStorageValue(NEW_USER_SINCE_KEY, new Date().toISOString());
  }
}

/**
 * When this account was made, read from the session Supabase keeps on the phone.
 * Asking Supabase for the session can wait on the network to renew it.
 * Empty when it can't be found.
 */
export async function readAccountCreatedAt(userId: string) {
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => AUTH_TOKEN_KEY.test(key));

  for (const key of keys) {
    try {
      const user = JSON.parse((await AsyncStorage.getItem(key)) ?? 'null')?.user;

      if (user?.id === userId && typeof user.created_at === 'string') {
        return user.created_at as string;
      }
    } catch {
      // Not a session this can read.
    }
  }

  return '';
}
