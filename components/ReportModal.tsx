import { useEffect, useState } from "react";
import { Platform, Text } from "react-native";
import { SheetFrame } from "./SheetFrame";
import { TextField } from "./TextField";
import { PrimaryButton } from "./PrimaryButton";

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

  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!visible) {
      setReason("");
      setFailed(false);
    }
  }, [visible]);

  const handleSubmit = async () => {
    if (sending) return;
    setSending(true);
    setFailed(false);
    try {
      await onSubmit(reason.trim() || undefined);
      onClose();
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  return (
    <SheetFrame title="Report content" visible={visible} onClose={onClose} busy={sending}>
      <Text className="mb-5 text-[15px] leading-[22px] text-text-secondary">
        Anything you share here helps us review this report.
      </Text>
      <TextField
        label="Details (optional)"
        placeholder="What happened?"
        value={reason}
        onChangeText={setReason}
        multiline
        autoFocus={Platform.OS === "web"}
        editable={!sending}
        error={failed ? "Couldn’t send your report. Please try again." : undefined}
      />
      <PrimaryButton className="mt-6" label="Send report" onPress={handleSubmit} loading={sending} />
    </SheetFrame>
  );
}
