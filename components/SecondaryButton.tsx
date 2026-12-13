import { Pressable, Text } from "react-native";
import * as Haptics from "expo-haptics";

export function SecondaryButton({
  label,
  onPress,
  className,
}: {
  label: string;
  onPress: () => void;
  className?: string;
}) {
  const handlePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onPress();
  };

  return (
    <Pressable
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={label}
      className={`min-h-[50px] items-center justify-center rounded-full bg-white/10 px-5 py-3 active:opacity-75 ${className ?? ""}`}
    >
      <Text className="text-center text-base font-semibold text-text-primary">{label}</Text>
    </Pressable>
  );
}
