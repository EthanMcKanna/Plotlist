import { ActivityIndicator, Pressable, Text } from "react-native";
import * as Haptics from "expo-haptics";

export function PrimaryButton({
  label,
  onPress,
  disabled = false,
  loading = false,
  className,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  className?: string;
  accessibilityLabel?: string;
}) {
  const inactive = disabled || loading;
  const handlePress = () => {
    if (!disabled && !loading) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      onPress();
    }
  };

  return (
    <Pressable
      onPress={handlePress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: inactive, busy: loading }}
      className={`min-h-[50px] flex-row items-center justify-center gap-2 rounded-full px-5 py-3 ${inactive ? "bg-dark-elevated" : "bg-[#F1F3F7] active:opacity-75 hover:opacity-90"} ${className ?? ""}`}
    >
      {loading && <ActivityIndicator color="#C2C8D3" />}
      <Text
        className={`shrink text-center text-base font-bold ${inactive ? "text-text-secondary" : "text-[#0D0F14]"}`}
      >
        {label}
      </Text>
    </Pressable>
  );
}
