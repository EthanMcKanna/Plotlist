import {
  Linking,
  StyleSheet,
  Modal,
  Platform,
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { WebView } from "react-native-webview";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type VideoPlayerModalProps = {
  visible: boolean;
  onClose: () => void;
  videoKey: string;
  title: string;
};

const EMBED_URL = (videoId: string) =>
  `https://www.youtube.com/embed/${videoId}?rel=0&modestbranding=1&autoplay=1`;

// YouTube requires a valid Referer for embedded playback (fixes error 153)
const ORIGIN = "https://com.emckanna.Plotlist";

// Web: react-native-webview has no browser implementation (it renders an
// unsupported-platform stub), so trailers play in a real <iframe> presented
// as a centered 16:9 lightbox — Escape and backdrop click both close it.
function WebVideoLightbox({ visible, onClose, videoKey, title }: VideoPlayerModalProps) {
  const { width, height } = useWindowDimensions();
  const playerWidth = Math.max(1, Math.min(width - 32, ((height - 108) * 16) / 9, 1120));
  const playerHeight = (playerWidth * 9) / 16;

  if (!visible) {
    return null;
  }

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 items-center justify-center bg-black/90">
        <Pressable accessible={false} onPress={onClose} style={StyleSheet.absoluteFill} />
        <View style={{ width: playerWidth }}>
          <View className="mb-2 flex-row items-center justify-between">
            <Text className="flex-1 pr-3 text-xl font-bold tracking-tight text-white" numberOfLines={1}>
              {title}
            </Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close trailer"
              className="h-11 w-11 items-center justify-center rounded-full bg-white/10 web:transition-colors hover:bg-white/20 active:bg-white/25"
            >
              <Ionicons name="close" size={20} color="#fff" />
            </Pressable>
          </View>
          <View
            className="overflow-hidden rounded-lg bg-black"
            style={{ width: playerWidth, height: playerHeight }}
          >
            <iframe
              src={EMBED_URL(videoKey)}
              title={title}
              width={playerWidth}
              height={playerHeight}
              style={{ border: 0, display: "block" }}
              allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
              allowFullScreen
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

export function VideoPlayerModal(props: VideoPlayerModalProps) {
  if (Platform.OS === "web") {
    return <WebVideoLightbox {...props} />;
  }
  return <NativeVideoPlayerModal {...props} />;
}

function NativeVideoPlayerModal({ visible, onClose, videoKey, title }: VideoPlayerModalProps) {
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View className="flex-1 bg-black">
        <View
          style={{
            paddingTop: insets.top + 8,
            paddingLeft: insets.left + 20,
            paddingRight: insets.right + 16,
          }}
          className="flex-row items-center justify-between gap-3 pb-3"
        >
          <Text
            accessibilityRole="header"
            className="flex-1 text-xl font-bold tracking-tight text-white"
            numberOfLines={2}
          >
            {title}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close trailer"
            onPress={onClose}
            className="h-11 w-11 items-center justify-center rounded-full bg-white/10 active:opacity-75"
          >
            <Ionicons name="close" size={22} color="#fff" />
          </Pressable>
        </View>
        <View className="flex-1 justify-center">
          <WebView
            source={{
              uri: EMBED_URL(videoKey),
              headers: { Referer: ORIGIN },
            }}
            style={{ flex: 1, backgroundColor: "#000" }}
            renderError={() => (
              <View className="flex-1 items-center justify-center gap-4 bg-black px-6">
                <Text className="text-base text-white">This video couldn’t load.</Text>
                <Pressable
                  accessibilityRole="link"
                  onPress={() =>
                    void Linking.openURL(
                      `https://www.youtube.com/watch?v=${encodeURIComponent(videoKey)}`,
                    )
                  }
                  className="min-h-[44px] justify-center rounded-full bg-white px-5"
                >
                  <Text className="font-semibold text-dark-bg">Open in YouTube</Text>
                </Pressable>
              </View>
            )}
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            javaScriptEnabled
            domStorageEnabled
            allowsFullscreenVideo
            scrollEnabled={false}
            bounces={false}
          />
        </View>
      </View>
    </Modal>
  );
}
