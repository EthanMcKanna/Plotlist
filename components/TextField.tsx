import { useState } from "react";
import { useAccent } from "../lib/appearanceStore";
import { Text, TextInput, TextInputProps, View } from "react-native";

import { GlassSurface } from "./NativeGlass";

export function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  secureTextEntry = false,
  autoCapitalize = "none",
  multiline = false,
  className,
  keyboardType,
  textContentType,
  autoComplete,
  maxLength,
  editable = true,
  prefix,
  hint,
  error,
  autoFocus,
  returnKeyType,
  onSubmitEditing,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  secureTextEntry?: boolean;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  multiline?: boolean;
  className?: string;
  keyboardType?: TextInputProps["keyboardType"];
  textContentType?: TextInputProps["textContentType"];
  autoComplete?: TextInputProps["autoComplete"];
  maxLength?: number;
  editable?: boolean;
  prefix?: string;
  hint?: string;
  error?: string;
  autoFocus?: boolean;
  returnKeyType?: TextInputProps["returnKeyType"];
  onSubmitEditing?: TextInputProps["onSubmitEditing"];
}) {
  const [focused, setFocused] = useState(false);
  const accent = useAccent();
  return (
    <View className={className}>
      <Text className="mb-2 text-sm font-semibold text-text-secondary">
        {label}
      </Text>
      {/* Text fields live in the content layer, so they render the solid
          surface treatment — Liquid Glass is reserved for floating controls. */}
      <GlassSurface
        radius={14}
        variant="surface"
        borderColor={error ? "#F87171" : focused ? accent.ramp[400] : "rgba(255,255,255,0.14)"}
        fallbackColor="rgba(22,26,34,0.84)"
        contentStyle={{
          minHeight: 50,
          alignItems: "center",
          flexDirection: "row",
        }}
      >
        {prefix ? (
          <Text className="pl-4 text-base text-text-tertiary">{prefix}</Text>
        ) : null}
        <TextInput
          accessibilityLabel={label}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          selectionColor={accent.ramp[400]}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor="#8993A6"
          secureTextEntry={secureTextEntry}
          autoCapitalize={autoCapitalize}
          multiline={multiline}
          keyboardType={keyboardType}
          textContentType={textContentType}
          autoComplete={autoComplete}
          maxLength={maxLength}
          editable={editable}
          autoFocus={autoFocus}
          returnKeyType={returnKeyType}
          onSubmitEditing={onSubmitEditing}
          className={`min-w-0 flex-1 py-3 text-[16px] text-text-primary ${
            prefix ? "pl-1 pr-4" : "px-4"
          } ${multiline ? "min-h-[96px]" : ""}`}
          style={multiline ? { textAlignVertical: "top" } : undefined}
        />
      </GlassSurface>
      {error ? (
        <Text className="mt-1.5 text-xs text-status-danger">{error}</Text>
      ) : hint ? (
        <Text className="mt-1.5 text-[13px] leading-[18px] text-text-secondary">{hint}</Text>
      ) : null}
    </View>
  );
}
