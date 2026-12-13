import type { ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useIsWideLayout, useWebSheetStyle } from "../lib/webLayout";

// Keep the close control in reach even when the keyboard covers most of
// the screen. The backdrop is a sibling so field taps never dismiss a sheet.
type SheetProps = {
  visible: boolean;
  title: string;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
};

export function SheetFrame({ visible, ...props }: SheetProps) {
  return visible ? <OpenSheet {...props} /> : null;
}

function OpenSheet({ title, onClose, busy = false, children }: Omit<SheetProps, "visible">) {
  const wide = useIsWideLayout();
  const sheet = useWebSheetStyle(510);
  const insets = useSafeAreaInsets();
  const close = () => {
    if (!busy) onClose();
  };
  // Restrict drag dismissal to the header so long lists retain native scrolling.
  const drag = PanResponder.create({
    onMoveShouldSetPanResponder: (_, { dx, dy }) => !busy && dy > 10 && dy > Math.abs(dx),
    onPanResponderRelease: (_, { dy, vy }) => {
      if (dy > 72 || (dy > 18 && vy > 0.7)) close();
    },
  });
  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        className={`flex-1 bg-black/60 ${wide ? "justify-center px-6" : "justify-end"}`}
      >
        <Pressable accessible={false} disabled={busy} onPress={close} style={StyleSheet.absoluteFill} />
        <View
          accessibilityViewIsModal
          onAccessibilityEscape={close}
          className={`max-h-[90%] overflow-hidden bg-[#161A22] ${wide ? "rounded-[26px]" : "rounded-t-[26px]"}`}
          style={sheet}
        >
          <View {...(wide ? {} : drag.panHandlers)}>
            {!wide && <View className="mt-2.5 h-1 w-9 self-center rounded-full bg-white/20" />}
            <View className="flex-row items-center gap-4 pb-2 pl-6 pr-4 pt-3">
              <Text
                accessibilityRole="header"
                numberOfLines={2}
                className="flex-1 text-[23px] font-bold leading-7 tracking-tight text-text-primary"
              >
                {title}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                disabled={busy}
                onPress={close}
                className="h-11 w-11 items-center justify-center rounded-full bg-white/10 active:opacity-70"
              >
                <Ionicons name="close" size={22} color="#F1F3F7" />
              </Pressable>
            </View>
          </View>
          <ScrollView
            style={{ flexGrow: 0 }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{
              paddingHorizontal: 24,
              paddingBottom: wide ? 24 : Math.max(24, insets.bottom + 12),
            }}
          >
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
