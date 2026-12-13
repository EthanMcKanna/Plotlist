import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";

import { VideoPlayerModal } from "./VideoPlayerModal";

type VideoPlayerProps = {
  videoKey: string;
  title: string;
  type: string;
};

export function VideoPlayer({ videoKey, title, type }: VideoPlayerProps) {
  const [modalVisible, setModalVisible] = useState(false);
  const thumbnailUrl = `https://img.youtube.com/vi/${videoKey}/hqdefault.jpg`;

  return (
    <>
      <Pressable
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          setModalVisible(true);
        }}
        accessibilityRole="button"
        accessibilityLabel={`Play ${title}`}
        className="w-64 web:transition-opacity active:opacity-80 hover:opacity-90"
      >
        <View className="relative">
          <Image
            source={{ uri: thumbnailUrl }}
            accessibilityLabel={title}
            style={{ width: 256, height: 144, borderRadius: 12 }}
            contentFit="cover"
            transition={200}
          />
          <View className="absolute bottom-3 left-3">
            <View className="h-11 w-11 items-center justify-center rounded-full bg-black/60">
              <Ionicons name="play" size={24} color="#ffffff" />
            </View>
          </View>
        </View>
        <Text className="mt-3 text-base font-semibold tracking-tight text-text-primary" numberOfLines={2}>
          {title}
        </Text>
        <Text className="mt-0.5 text-sm text-text-secondary">{type}</Text>
      </Pressable>
      <VideoPlayerModal
        visible={modalVisible}
        onClose={() => setModalVisible(false)}
        videoKey={videoKey}
        title={title}
      />
    </>
  );
}
