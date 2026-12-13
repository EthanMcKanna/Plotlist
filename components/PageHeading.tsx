import type { ReactNode } from "react";
import { Text } from "react-native";

// Page titles share a type scale. The surrounding toolbar owns placement,
// so a long name or a larger text setting can wrap without clipping.
export function PageHeading({ children }: { children: ReactNode }) {
  return (
    <Text
      accessibilityRole="header"
      className="shrink text-[28px] font-extrabold leading-[34px] tracking-tight text-text-primary"
    >
      {children}
    </Text>
  );
}
