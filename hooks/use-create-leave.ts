import { type Href, useNavigation, useRouter } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { useEffect } from 'react';
import { BackHandler } from 'react-native';

/** Going back: from the code step to the details, and never halfway through a save. */
export function useCreateLeave({
  isLinking,
  isSaveRunning,
  isSaving,
  onBackToDetails,
  returnTo,
}: {
  isLinking: boolean;
  /** Known at once, before the screen has drawn that it is saving. */
  isSaveRunning: () => boolean;
  isSaving: boolean;
  onBackToDetails: () => void;
  returnTo: Href;
}) {
  const navigation = useNavigation();
  const router = useRouter();

  // Only intercept an actual attempt to leave an unfinished link-code step.
  // Once saving starts, the success redirect must be allowed to remove this screen.
  usePreventRemove(isLinking && !isSaving, onBackToDetails);

  // Leaving halfway through a save would allow saving the same checkpoint again from setup.
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !isSaving });

    if (!isSaving) {
      return;
    }

    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [isSaving, navigation]);

  return () => {
    if (isSaveRunning()) {
      return;
    }

    if (router.canGoBack()) {
      router.back();
      return;
    }

    router.replace(returnTo);
  };
}
