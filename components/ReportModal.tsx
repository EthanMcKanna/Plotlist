import { useEffect, useState } from "react";
import { Modal, Platform, Pressable, Text, TextInput, View } from "react-native";

import { useIsWideLayout, useWebSheetStyle } from "../lib/webLayout";
import { GlassSurface } from "./NativeGlass";
import { PrimaryButton } from "./PrimaryButton";
import { SecondaryButton } from "./SecondaryButton";

export function ReportModal({
  visible,
  onClose,
  onSubmit,
}: {
  visible: boolean;
  onClose: () => void;
  onSubmit: (reason?: string) => void | Promise<void>;
}) {
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (!visible) {
      setReason("");
    }
  }, [visible]);

  const handleSubmit = async () => {
    await onSubmit(reason.trim() ? reason.trim() : undefined);
    setReason("");
    onClose();
  };

  const isWideLayout = useIsWideLayout();
  const sheetStyle = useWebSheetStyle(440);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <Pressable
        onPress={onClose}
        className={`flex-1 bg-black/50 px-6 py-16 ${
          isWideLayout ? "justify-center" : ""
        }`}
      >
        <Pressable onPress={(e) => e.stopPropagation()} style={sheetStyle}>
          <GlassSurface radius={8} variant="sheet" contentStyle={{ padding: 16 }}>
          <Text className="text-xl font-bold tracking-tight text-text-primary">
            Report content
          </Text>
          <Text className="mt-2 text-sm leading-5 text-text-secondary">
            Tell us what’s wrong (optional).
          </Text>
          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder="Reason"
            multiline
            // Web: the dialog opened for exactly this field, so focus it.
            autoFocus={Platform.OS === "web"}
            placeholderTextColor="#8993A6"
            className="mt-4 min-h-[120px] rounded-2xl border border-dark-border bg-dark-card px-4 py-3 text-[16px] text-text-primary"
          />
          <View className="mt-4 flex-row gap-3">
            <SecondaryButton label="Cancel" onPress={onClose} className="flex-1" />
            <PrimaryButton label="Submit" onPress={handleSubmit} className="flex-1" />
          </View>
          </GlassSurface>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
