import { Platform, Switch, Text, TextInput, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useAccent } from "../lib/appearanceStore";
import { PrimaryButton } from "./PrimaryButton";

// Shared create/edit fields for lists so both flows stay visually identical.
export function ListForm({
  title,
  description,
  isPublic,
  commentsEnabled = true,
  saving,
  submitLabel,
  savingLabel,
  autoFocus,
  onChangeTitle,
  onChangeDescription,
  onToggleVisibility,
  onToggleComments,
  onSubmit,
}: {
  title: string;
  description: string;
  isPublic: boolean;
  commentsEnabled?: boolean;
  saving: boolean;
  submitLabel: string;
  savingLabel: string;
  autoFocus?: boolean;
  onChangeTitle: (value: string) => void;
  onChangeDescription: (value: string) => void;
  onToggleVisibility: () => void;
  onToggleComments?: () => void;
  onSubmit: () => void;
}) {
  const accent = useAccent();
  const canSubmit = Boolean(title.trim()) && !saving;
  return (
    <View>
      {/* text-[16px] instead of text-base: Tailwind's text-base carries a
          24px lineHeight, which vertically misaligns single-line TextInputs
          on iOS. */}
      <TextInput
        value={title}
        onChangeText={onChangeTitle}
        placeholder="List name"
        accessibilityLabel="List name"
        editable={!saving}
        selectionColor={accent.ramp[300]}
        placeholderTextColor="#8993A6"
        autoFocus={autoFocus}
        maxLength={100}
        // Web only: Enter submits. Native keeps the plain return key —
        // submitting from the keyboard would skip the description field.
        {...(Platform.OS === "web"
          ? {
              returnKeyType: "done" as const,
              onSubmitEditing: () => {
                if (canSubmit) onSubmit();
              },
            }
          : null)}
        className="border-b border-white/15 py-3 text-[16px] font-semibold text-text-primary"
      />
      <TextInput
        value={description}
        onChangeText={onChangeDescription}
        placeholder="Description (optional)"
        accessibilityLabel="Description (optional)"
        editable={!saving}
        selectionColor={accent.ramp[300]}
        placeholderTextColor="#8993A6"
        multiline
        maxLength={500}
        className="min-h-[88px] py-3 text-[16px] text-text-primary"
        style={{ textAlignVertical: "top" }}
      />
      {[
        {
          label: "Public list",
          detail: isPublic ? "Other people can see this list." : "Only you can see this list.",
          value: isPublic,
          toggle: onToggleVisibility,
        },
        ...(isPublic && onToggleComments
          ? [
              {
                label: "Allow comments",
                detail: "Anyone who can see this list can comment.",
                value: commentsEnabled,
                toggle: onToggleComments,
              },
            ]
          : []),
      ].map((row) => (
        <View key={row.label} className="flex-row items-center gap-4 border-t border-white/10 py-3.5">
          <View className="flex-1">
            <Text className="text-base font-medium text-text-primary">{row.label}</Text>
            <Text className="mt-0.5 text-sm leading-5 text-text-secondary">{row.detail}</Text>
          </View>
          <Switch
            value={row.value}
            disabled={saving}
            accessibilityLabel={row.label}
            onValueChange={() => {
              void Haptics.selectionAsync();
              row.toggle();
            }}
            trackColor={{ false: "#2A2F3A", true: accent.ramp[500] }}
            thumbColor="#FFFFFF"
            ios_backgroundColor="#2A2F3A"
          />
        </View>
      ))}
      <PrimaryButton
        className="mt-4"
        onPress={onSubmit}
        disabled={!canSubmit}
        loading={saving}
        label={saving ? savingLabel : submitLabel}
      />
    </View>
  );
}
