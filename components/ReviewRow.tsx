import { memo } from "react";
import { Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Ionicons } from "@expo/vector-icons";
import { LinkPressable } from "./LinkPressable";
import { Poster } from "./Poster";
import { Avatar } from "./Avatar";
import { formatEpisodeCode, formatCompactRelativeTime } from "../lib/format";

export function getReviewRowEpisodeLabel({
  seasonNumber,
  episodeNumber,
}: {
  seasonNumber?: number | null;
  episodeNumber?: number | null;
}) {
  if (typeof seasonNumber !== "number" || typeof episodeNumber !== "number") {
    return null;
  }
  return formatEpisodeCode(seasonNumber, episodeNumber);
}

type ReviewProps = {
  id: string;
  showTitle?: string;
  posterUrl?: string | null;
  rating: number;
  reviewText?: string | null;
  authorName?: string | null;
  authorUsername?: string | null;
  authorAvatarUrl?: string | null;
  createdAt?: number;
  spoiler?: boolean;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
};

export const ReviewRowCompact = memo(function ReviewRowCompact(props: ReviewProps) {
  return <ReviewRow {...props} authorName={props.authorName ?? "Someone"} />;
});

export const ReviewRow = memo(function ReviewRow(props: ReviewProps) {
  const { id, authorName, authorAvatarUrl, authorUsername, showTitle, posterUrl,
    rating, createdAt, reviewText, spoiler } = props;
  const title = authorName ?? showTitle ?? "Review";
  const secondary = authorName && showTitle ? showTitle : authorUsername ? `@${authorUsername}` : null;
  const episode = getReviewRowEpisodeLabel(props);
  const pending = id.startsWith("optimistic:");
  const row = (
    <View className="flex-row gap-3 py-3.5">
      {authorName ? <Avatar uri={authorAvatarUrl} label={authorName} size={36} />
        : <Poster uri={posterUrl} width={reviewText ? 58 : 42} />}
      <View className="flex-1 justify-center">
        <View className="flex-row items-center gap-3">
          <Text className="flex-1 text-[16px] font-semibold text-text-primary" numberOfLines={2}>{title}</Text>
          <Text className="text-[14px] font-semibold tabular-nums text-amber-300">★ {rating}/5</Text>
        </View>
        <View className="mt-1 flex-row flex-wrap items-center gap-x-2">
          {secondary && <Text numberOfLines={1} className="shrink text-[13px] text-text-secondary">{secondary}</Text>}
          {episode && <Text className="text-[13px] font-semibold text-brand-300">{episode}</Text>}
          {(pending || !!createdAt) && (
            <Text className="text-[13px] text-text-tertiary">{pending ? "Saving…" : formatCompactRelativeTime(createdAt!)}</Text>
          )}
        </View>
        {reviewText ? spoiler ? (
          <View className="mt-2 flex-row items-center gap-2">
            <Ionicons name="eye-off-outline" size={15} color="#9BA1B0" />
            <Text className="text-[14px] text-text-secondary">Contains spoilers</Text>
          </View>
        ) : (
          <Text numberOfLines={4} className="mt-2 text-[16px] leading-[23px] text-text-primary">{reviewText}</Text>
        ) : null}
      </View>
    </View>
  );
  if (pending) return row;
  return (
    <LinkPressable
      href={`/review/${id}`}
      onPress={() => void Haptics.selectionAsync()}
      className="web:transition-opacity active:opacity-65 hover:opacity-80"
    >
      {row}
    </LinkPressable>
  );
});
