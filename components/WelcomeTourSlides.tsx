import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { StyleSheet, Text, View } from "react-native";
import { CURATED_SHOWS } from "../lib/curatedShows";

export const WELCOME_SLIDES = [
  {
    key: "welcome",
    show: "sev",
    label: "Plotlist",
    title: "Your life in TV.",
    description:
      "Keep a diary of the shows you watch, find your next series and see what your friends are into.",
  },
  {
    key: "track",
    show: "bear",
    label: "Diary",
    title: "Remember how it felt.",
    description:
      "Log an episode, give the season a rating or write a review while the credits roll. Revisit it all in your stats.",
  },
  {
    key: "up-next",
    show: "and",
    label: "Up next",
    title: "Right where you left off.",
    description:
      "See the next episode in your queue, check the calendar for new releases and catch up with a recap.",
  },
  {
    key: "discover",
    show: "plur",
    label: "Discovery",
    title: "Find that feeling again.",
    description:
      "Ask Plotlist for something as specific as a slow, unsettling mystery. Save the best picks to your watchlist.",
  },
  {
    key: "friends",
    show: "succ",
    label: "Friends",
    title: "Compare notes.",
    description:
      "Follow friends, read their reviews and see which shows you both love. Build a Blend to pick one to watch together.",
  },
];

export function TourStill({
  index,
  hero = false,
  caption = true,
}: {
  index: number;
  hero?: boolean;
  caption?: boolean;
}) {
  const show = CURATED_SHOWS.find(({ id }) => id === WELCOME_SLIDES[index].show)!;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} className="overflow-hidden bg-dark-card">
      <Image
        source={{ uri: show.b }}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        priority={index === 0 ? "high" : "normal"}
        accessible={false}
      />
      <LinearGradient
        colors={["rgba(13,15,20,0.42)", "transparent", "#0D0F14"]}
        locations={[0, 0.42, 1]}
        style={StyleSheet.absoluteFill}
      />
      {hero ? (
        <LinearGradient
          colors={["#0D0F14", "rgba(13,15,20,0.78)", "transparent"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          locations={[0, 0.34, 0.8]}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        caption && (
          <Text className="absolute bottom-4 right-6 text-xs font-medium text-text-secondary">
            {show.t}
          </Text>
        )
      )}
    </View>
  );
}
