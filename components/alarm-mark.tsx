import { Ionicons } from '@expo/vector-icons';
import { useWindowDimensions } from 'react-native';

/** The quiet sign that a checkpoint rings. Sits inside a line of text, which says it for VoiceOver. */
export function AlarmMark({ color, size = 15 }: { color: string; size?: number }) {
  const { fontScale } = useWindowDimensions();

  return <Ionicons allowFontScaling={false} maxFontSizeMultiplier={1} color={color} name="alarm-outline" size={size * Math.min(fontScale, 1.6)} />;
}
