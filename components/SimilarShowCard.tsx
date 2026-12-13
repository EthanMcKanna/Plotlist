import { memo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { guardedPush } from "../lib/navigation";
import { notifyError } from "../lib/dialogs";
import { useAction } from "../lib/plotlist/react";
import { api } from "../lib/plotlist/api";
import { facetByKey } from "../lib/plotlist/facets";
import type { RelatedShow } from "../lib/relatedShows";
import { seedShowPreview } from "../lib/showPreview";
import { LinkPressable } from "./LinkPressable";
import { Poster } from "./Poster";

export const SimilarShowCard = memo(function SimilarShowCard({ item, selected }: {
  item: RelatedShow;
  selected: string;
}) {
  const ingestShow = useAction(api.shows.ingestFromCatalog);
  const [pending, setPending] = useState(false);
  const { showId, externalId, title, year, posterUrl, facetKeys, genres, preview } = item;
  const why = facetKeys.filter((key) => key !== selected).map((key) => facetByKey(key)?.title);
  const detail = (why.length ? why : genres).slice(0, 2).join(" · ");

  const handleIngest = async () => {
    if (!externalId || pending) return;
    setPending(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const id = await ingestShow({ externalSource: "tmdb", externalId, title, posterUrl, year });
      seedShowPreview(id, preview);
      guardedPush(`/show/${id}`);
    } catch {
      notifyError("Couldn’t open show", "Please try again.");
    } finally {
      setPending(false);
    }
  };

  const props = {
    accessibilityLabel: [`Open ${title}`, year, detail].filter(Boolean).join(". "),
    className: "flex-row items-center gap-3 py-1.5 active:opacity-75 hover:opacity-80 web:transition-opacity",
  };
  const content = (
    <>
      <Poster uri={posterUrl} alt={title} width={68} />
      <View className="min-w-0 flex-1">
        <Text className="text-[16px] font-bold leading-5 text-text-primary" numberOfLines={2}>{title}</Text>
        {year ? <Text className="mt-1 text-[12px] text-text-tertiary">{year}</Text> : null}
        {detail ? (
          <Text className="mt-1 text-[13px] leading-[17px] text-text-secondary" numberOfLines={2}>{detail}</Text>
        ) : null}
      </View>
    </>
  );
  return showId ? (
    <LinkPressable
      {...props}
      href={{ pathname: "/show/[id]", params: { id: showId } }}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        seedShowPreview(showId, preview);
      }}
    >{content}</LinkPressable>
  ) : (
    <Pressable {...props} onPress={handleIngest} accessibilityRole="button"
      disabled={pending} accessibilityState={{ busy: pending }}>
      {content}
    </Pressable>
  );
});
