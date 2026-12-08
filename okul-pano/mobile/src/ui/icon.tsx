import { View } from 'react-native';
import { ICONS, type IconName } from '../icons.tsx';
import { colors } from '../theme.ts';

/** Simge (Tabler); `name` kısa addır, karşılığı src/icons.tsx'te */
export function Icon({ name, size = 22, color = colors.ink, strokeWidth = 2 }: { name: IconName; size?: number; color?: string; strokeWidth?: number }) {
  const C = ICONS[name];
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <C size={size} color={color} strokeWidth={strokeWidth} />
    </View>
  );
}
