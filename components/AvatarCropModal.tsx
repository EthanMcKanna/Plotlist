import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import * as Haptics from "expo-haptics";

import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useIsWideLayout } from "../lib/webLayout";

// Crop box tracks the viewport but is capped so desktop web (and resizes)
// keep a sensible circle; phone sizes are unchanged (width - 80 < 400).
const MAX_CROP_SIZE = 400;

function clamp(val: number, min: number, max: number) {
  "worklet";
  return Math.min(max, Math.max(min, val));
}

type Props = {
  visible: boolean;
  imageUri: string | null;
  imageWidth: number;
  imageHeight: number;
  onCrop: (croppedUri: string) => void;
  onCancel: () => void;
};

export function AvatarCropModal({
  visible,
  imageUri,
  imageWidth,
  imageHeight,
  onCrop,
  onCancel,
}: Props) {
  const insets = useSafeAreaInsets();
  const [cropping, setCropping] = useState(false);
  const { width: screenW, height: screenH } = useWindowDimensions();
  // Centered dialog on desktop web and wide iPad windows; phones keep the
  // fullscreen slide-up takeover.
  const isWideLayout = useIsWideLayout();
  const containerW = isWideLayout ? Math.min(screenW - 48, 560) : screenW;
  const CROP_SIZE = Math.min(containerW - 64, Math.max(96, screenH - 238 - insets.top - insets.bottom), MAX_CROP_SIZE);
  const OVERLAY_BORDER = Math.max(screenW, screenH);
  const cropAreaRef = useRef<View>(null);

  const baseScale =
    imageWidth > 0 && imageHeight > 0
      ? Math.max(CROP_SIZE / imageWidth, CROP_SIZE / imageHeight)
      : 1;

  const imgW = imageWidth;
  const imgH = imageHeight;
  const bScale = baseScale;
  const cropSz = CROP_SIZE;

  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedTX = useSharedValue(0);
  const savedTY = useSharedValue(0);

  const reset = useCallback(() => {
    scale.value = savedScale.value = 1;
    translateX.value = savedTX.value = 0;
    translateY.value = savedTY.value = 0;
  }, [scale, savedScale, translateX, translateY, savedTX, savedTY]);

  useEffect(() => {
    if (visible) reset();
  }, [visible, imageUri, reset, cropSz]);

  // Web-only wheel-to-zoom: mice have no pinch gesture. Drives the same
  // shared values as the pinch, with the same >=1 floor and pan clamping.
  useEffect(() => {
    if (Platform.OS !== "web" || !visible) return;
    const node = cropAreaRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== "function") return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const next = Math.max(1, scale.value * Math.exp(-event.deltaY * 0.002));
      scale.value = next;
      savedScale.value = next;
      const maxTX = Math.max(0, (imgW * bScale * next - cropSz) / 2);
      const maxTY = Math.max(0, (imgH * bScale * next - cropSz) / 2);
      const clampedX = clamp(translateX.value, -maxTX, maxTX);
      const clampedY = clamp(translateY.value, -maxTY, maxTY);
      translateX.value = clampedX;
      translateY.value = clampedY;
      savedTX.value = clampedX;
      savedTY.value = clampedY;
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [visible, imgW, imgH, bScale, cropSz, scale, savedScale, translateX, translateY, savedTX, savedTY]);

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      "worklet";
      scale.value = Math.max(1, savedScale.value * e.scale);
    })
    .onEnd(() => {
      "worklet";
      savedScale.value = scale.value;
      const maxTX = Math.max(0, (imgW * bScale * scale.value - cropSz) / 2);
      const maxTY = Math.max(0, (imgH * bScale * scale.value - cropSz) / 2);
      const clampedX = clamp(translateX.value, -maxTX, maxTX);
      const clampedY = clamp(translateY.value, -maxTY, maxTY);
      translateX.value = withSpring(clampedX, { damping: 20, stiffness: 200 });
      translateY.value = withSpring(clampedY, { damping: 20, stiffness: 200 });
      savedTX.value = clampedX;
      savedTY.value = clampedY;
    });

  const pan = Gesture.Pan()
    .onUpdate((e) => {
      "worklet";
      translateX.value = savedTX.value + e.translationX;
      translateY.value = savedTY.value + e.translationY;
    })
    .onEnd(() => {
      "worklet";
      const maxTX = Math.max(0, (imgW * bScale * scale.value - cropSz) / 2);
      const maxTY = Math.max(0, (imgH * bScale * scale.value - cropSz) / 2);
      const clampedX = clamp(translateX.value, -maxTX, maxTX);
      const clampedY = clamp(translateY.value, -maxTY, maxTY);
      translateX.value = withSpring(clampedX, { damping: 20, stiffness: 200 });
      translateY.value = withSpring(clampedY, { damping: 20, stiffness: 200 });
      savedTX.value = clampedX;
      savedTY.value = clampedY;
    });

  const composed = Gesture.Simultaneous(pinch, pan);

  const animatedStyle = useAnimatedStyle(() => ({
    width: imgW * bScale,
    height: imgH * bScale,
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  const handleCrop = useCallback(async () => {
    if (!imageUri || cropping) return;
    setCropping(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    try {
      const s = savedScale.value;
      const tx = savedTX.value;
      const ty = savedTY.value;

      const cropRadiusPx = cropSz / (2 * bScale * s);
      const cx = imgW / 2 - tx / (bScale * s);
      const cy = imgH / 2 - ty / (bScale * s);
      let size = cropRadiusPx * 2;

      let originX = cx - cropRadiusPx;
      let originY = cy - cropRadiusPx;

      if (originX < 0) originX = 0;
      if (originY < 0) originY = 0;
      if (originX + size > imgW) {
        originX = imgW - size;
        if (originX < 0) {
          originX = 0;
          size = imgW;
        }
      }
      if (originY + size > imgH) {
        originY = imgH - size;
        if (originY < 0) {
          originY = 0;
          size = imgH;
        }
      }

      const result = await manipulateAsync(
        imageUri,
        [
          {
            crop: {
              originX: Math.round(originX),
              originY: Math.round(originY),
              width: Math.round(size),
              height: Math.round(size),
            },
          },
          { resize: { width: 512, height: 512 } },
        ],
        { compress: 0.85, format: SaveFormat.JPEG },
      );

      onCrop(result.uri);
    } catch (error) {
      console.error("Crop failed:", error);
    } finally {
      setCropping(false);
    }
  }, [imageUri, cropping, savedScale, savedTX, savedTY, bScale, imgW, imgH, cropSz, onCrop]);

  if (!imageUri) return null;

  const overlayTotal = CROP_SIZE + OVERLAY_BORDER * 2;
  // The image transform and crop mask must have the exact same center.
  const cropAreaH = CROP_SIZE + 48;
  const body = (
    <View
      style={
        isWideLayout ? [styles.dialogPanel, { width: containerW }] : styles.container
      }
    >
      {/* Header */}
      <View style={[styles.header, { paddingTop: isWideLayout ? 16 : insets.top + 8 }]}>
        <Pressable
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onCancel();
          }}
          hitSlop={12}
          disabled={cropping}
          accessibilityRole="button"
          accessibilityLabel="Cancel cropping"
        >
          <Text style={styles.headerButton}>Cancel</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Profile photo</Text>
        <Pressable
          onPress={handleCrop}
          hitSlop={12}
          disabled={cropping}
          accessibilityRole="button"
          accessibilityLabel="Crop and use photo"
        >
          {cropping ? (
            <ActivityIndicator color="#F1F3F7" size="small" />
          ) : (
            <Text
              style={[
                styles.headerButton,
                styles.headerDone,
                { color: "#0D0F14" },
              ]}
            >
              Done
            </Text>
          )}
        </Pressable>
      </View>

      {/* Crop area */}
      <View
        ref={cropAreaRef}
        style={[
          styles.cropContainer,
          isWideLayout ? { flex: 0, height: cropAreaH } : null,
        ]}
      >
        <GestureDetector gesture={composed}>
          <Animated.Image
            source={{ uri: imageUri }}
            style={animatedStyle}
            resizeMode="cover"
          />
        </GestureDetector>

        {/* Circular mask overlay */}
        <View style={[StyleSheet.absoluteFill, styles.pointerNone, { alignItems: "center", justifyContent: "center" }]}>
          <View
            style={[
              styles.maskOverlay,
              {
                width: overlayTotal,
                height: overlayTotal,
                borderRadius: overlayTotal / 2,
                borderWidth: OVERLAY_BORDER,

              },
            ]}
          />
          {/* Circle outline */}
          <View
            style={[
              styles.circleOutline,
              {
                width: CROP_SIZE,
                height: CROP_SIZE,
                borderRadius: CROP_SIZE / 2,

              },
            ]}
          />
        </View>
      </View>

      {/* Footer hint */}
      <View style={[styles.footer, { paddingBottom: isWideLayout ? 16 : insets.bottom + 8 }]}>
        <Text style={styles.footerText}>
          {Platform.OS === "web"
            ? "Scroll to zoom, drag to reposition"
            : "Pinch to zoom, drag to reposition"}
        </Text>
        <Pressable accessibilityRole="button" onPress={reset} disabled={cropping} className="min-h-[44px] justify-center">
          <Text className="text-[15px] font-semibold text-brand-300">Reset position</Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <Modal
      visible={visible}
      animationType={isWideLayout ? "fade" : "slide"}
      transparent={isWideLayout}
      presentationStyle={isWideLayout ? "overFullScreen" : "fullScreen"}
      onRequestClose={() => { if (!cropping) onCancel(); }}
    >
      {isWideLayout ? <View style={styles.dialogBackdrop}>{body}</View> : body}
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0D0F14",
  },
  dialogBackdrop: {
    alignItems: "center",
    backgroundColor: "rgba(0,0,0,0.6)",
    flex: 1,
    justifyContent: "center",
  },
  dialogPanel: {
    backgroundColor: "#0D0F14",
    borderColor: "rgba(255,255,255,0.1)",
    borderRadius: 24,
    borderWidth: 1,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 60,
    paddingBottom: 16,
  },
  headerButton: {
    fontSize: 17,
    color: "#9BA1B0",
    fontWeight: "500",
  },
  headerDone: {
    fontWeight: "700",
    backgroundColor: "#F1F3F7",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 22,
    overflow: "hidden",
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: "600",
    color: "#F1F3F7",
  },
  cropContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  maskOverlay: {
    position: "absolute",
    borderColor: "rgba(13, 15, 20, 0.8)",
    backgroundColor: "transparent",
  },
  circleOutline: {
    position: "absolute",
    borderWidth: 1.5,
    borderColor: "rgba(255, 255, 255, 0.25)",
  },
  footer: {
    alignItems: "center",
    paddingBottom: 48,
    paddingTop: 16,
  },
  footerText: {
    fontSize: 14,
    color: "#8993A6",
  },
  pointerNone: {
    pointerEvents: "none",
  },
});
