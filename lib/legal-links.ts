import { openBrowserAsync } from 'expo-web-browser';
import { Linking } from 'react-native';

import { readLegalLinks } from '@/lib/legal-links-plan';

/** Written out in full, because Expo only fills in settings it can find by name. */
export const legalLinks = readLegalLinks({
  privacyUrl: process.env.EXPO_PUBLIC_PRIVACY_URL,
  termsUrl: process.env.EXPO_PUBLIC_TERMS_URL,
  supportEmail: process.env.EXPO_PUBLIC_SUPPORT_EMAIL,
});

/** Opens a web page inside the app, or a new email. Throws if the phone can't. */
export async function openLegalLink(address: string) {
  if (address.startsWith('https://')) {
    await openBrowserAsync(address);
    return;
  }

  await Linking.openURL(`mailto:${address}`);
}
