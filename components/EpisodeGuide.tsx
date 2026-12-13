import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, type ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";

import { useAccent } from "../lib/appearanceStore";
import { EPISODES_PER_PAGE, episodePage, type GuidePosition, type SeasonLoadState } from "../lib/seasonGuide";
import { useIsWideLayout } from "../lib/webLayout";
import { formatAirDate } from "../lib/format";
import { resizeTmdbImageUrl } from "../lib/tmdbImages";
import { HorizontalRail } from "./HorizontalRail";
import { ImdbLogo } from "./ImdbBadge";
import { ShimmerBlock } from "./ShowDetailSkeleton";

type EpisodeGuideEpisode = {
  id: number | string;
  name: string;
  episodeNumber: number;
  episode_number?: number;
  airDate?: string | null;
  air_date?: string | null;
  overview?: string | null;
  stillPath?: string | null;
  still_path?: string | null;
  voteAverage?: number;
  voteCount?: number;
  vote_average?: number;
  vote_count?: number;
};

type EpisodeGuideSeason = {
  id: number | string;
  name: string;
  season_number: number;
  air_date?: string | null;
  episode_count?: number;
  posterPath?: string | null;
  poster_path?: string | null;
};

type EpisodeGuideImdbSeason = {
  averageRating: number | null;
  episodes: { episodeNumber: number; rating: number }[];
};

type EpisodeGuideProps = {
  seasons: EpisodeGuideSeason[];
  initialPosition?: GuidePosition | null;
  seasonDetailsByNumber: Record<number, { episodes?: EpisodeGuideEpisode[] } | undefined>;
  seasonLoadStateByNumber: Record<number, SeasonLoadState | undefined>;
  seasonLoadErrorByNumber: Record<number, string | undefined>;
  // Missing key = ratings still loading for that season; null = resolved
  // with no IMDb ratings.
  imdbSeasonRatings?: Record<number, EpisodeGuideImdbSeason | null>;
  isAuthenticated: boolean;
  watchedEpisodeSet: Set<string>;
  // "S1E2" → number of logged viewings; ×N badge appears from 2 up.
  episodeLogCounts?: Map<string, number>;
  myEpisodeRatingMap: Map<string, { rating: number; reviewText?: string }>;
  isEpisodeAvailable: (airDate?: string | null) => boolean;
  onRequestSeason: (seasonNumber: number) => void;
  onRetrySeason: (seasonNumber: number) => void;
  onMarkSeasonWatched: (
    seasonNumber: number,
    episodes: { episodeNumber: number; title: string }[],
  ) => void;
  onUnmarkSeasonWatched: (seasonNumber: number) => void;
  onToggleEpisode: (seasonNumber: number, episode: EpisodeGuideEpisode) => void;
  onSelectEpisode: (seasonName: string, seasonNumber: number, episode: EpisodeGuideEpisode) => void;
};

function tmdbImageUrl(path: unknown, size = "original") {
  if (typeof path !== "string" || path.length === 0) {
    return null;
  }
  if (path.startsWith("http://") || path.startsWith("https://")) {
    return path;
  }
  return `https://image.tmdb.org/t/p/${size}${path}`;
}

function EpisodeGuideComponent({
  seasons,
  initialPosition,
  seasonDetailsByNumber,
  seasonLoadStateByNumber,
  seasonLoadErrorByNumber,
  imdbSeasonRatings,
  isAuthenticated,
  watchedEpisodeSet,
  episodeLogCounts,
  myEpisodeRatingMap,
  isEpisodeAvailable,
  onRequestSeason,
  onRetrySeason,
  onMarkSeasonWatched,
  onUnmarkSeasonWatched,
  onToggleEpisode,
  onSelectEpisode,
}: EpisodeGuideProps) {
  const accent = useAccent();
  const wide = useIsWideLayout();

  const [selection, setSelection] = useState<{ number: number; page: number }>();
  const railRef = useRef<ScrollView>(null);
  const selectedChip = useRef<View>(null);
  const target = selection?.number ?? initialPosition?.seasonNumber;
  const season = seasons.find((item) => item.season_number === target) ?? seasons[0];
  const number = season?.season_number;
  const details = seasonDetailsByNumber[number];

  // A progress response can change the target without resizing any chip.
  // Scroll only this strip, never the document or a manually chosen season.
  useLayoutEffect(() => {
    if (Platform.OS !== "web" || selection || !number) return;
    const chip = selectedChip.current as unknown as HTMLElement | null;
    const viewport = railRef.current?.getScrollableNode?.() as HTMLElement | undefined;
    if (!chip || !viewport) return;
    const left = chip.getBoundingClientRect().left - viewport.getBoundingClientRect().left;
    viewport.scrollLeft = Math.max(0, viewport.scrollLeft + left - 48);
  }, [number, selection, seasons.length]);

  // Only normalize the active season. Neither a progress change nor ratings
  // arriving for another season should reparse all the stills and air dates.
  const episodes = useMemo(
    () =>
      (details?.episodes ?? []).map((episode) => {
        const airDate = episode.airDate ?? episode.air_date ?? null;
        const stillPath = episode.stillPath ?? tmdbImageUrl(episode.still_path, "w780");
        return {
          ...episode,
          airDate,
          episodeNumber: episode.episodeNumber ?? episode.episode_number,
          stillPath,
          // Use a thumbnail in the row. The episode
          // sheet keeps reading the full-size stillPath.
          cardStillUri: resizeTmdbImageUrl(stillPath, "w300"),
          isAvailable: isEpisodeAvailable(airDate),
          voteAverage: episode.voteAverage ?? episode.vote_average ?? 0,
          voteCount: episode.voteCount ?? episode.vote_count ?? 0,
        };
      }),
    [details, isEpisodeAvailable],
  );
  const available = useMemo(() => episodes.filter((e) => e.isAvailable), [episodes]);
  const imdb = imdbSeasonRatings?.[number];
  const ratings = useMemo(
    () => new Map(imdb?.episodes.map((e) => [e.episodeNumber, e.rating])),
    [imdb],
  );

  if (!season) return null;

  const watched = available.filter((e) =>
    watchedEpisodeSet.has(`S${number}E${e.episodeNumber}`),
  ).length;
  const complete = available.length > 0 && watched === available.length;
  const state = seasonLoadStateByNumber[number] ?? "idle";
  const poster = season.posterPath ?? tmdbImageUrl(season.poster_path, "w342");
  const seasonAction = `${complete ? "Unmark" : "Mark"} ${season.name} watched`;
  const initialIndex = !selection && number === initialPosition?.seasonNumber
    ? episodes.findIndex((e) => e.episodeNumber === initialPosition.episodeNumber)
    : 0;
  const { page, start, end, pages } = episodePage(
    episodes.length,
    selection?.number === number ? selection.page : Math.floor(initialIndex / EPISODES_PER_PAGE),
  );
  const count = episodes.length || season.episode_count || 0;
  // A manual jump avoids unexpectedly moving the page under a tap when
  // marking the last unwatched episode in a batch.
  const nextIndex =
    isAuthenticated && watched > 0 && !complete
      ? episodes.findIndex(
          (e) => e.isAvailable && !watchedEpisodeSet.has(`S${number}E${e.episodeNumber}`),
        )
      : -1;
  const nextPage = Math.floor(nextIndex / EPISODES_PER_PAGE);

  return (
    <View className="mt-8">
      <Text
        accessibilityRole="header"
        className="px-6 text-xl font-bold tracking-tight text-text-primary"
      >
        Episodes
      </Text>
      {seasons.length > 1 ? (
        <View className="mt-3">
          <HorizontalRail
            sideControls
            scrollRef={railRef}
            accessibilityLabel="Choose a season"
            contentContainerStyle={{ paddingHorizontal: 24, gap: 8 }}
          >
            {seasons.map((item) => {
              const selected = item.season_number === number;
              return (
                <Pressable
                  key={item.season_number}
                  ref={selected && Platform.OS === "web" ? selectedChip : undefined}
                  onLayout={Platform.OS !== "web" && selected && !selection && item !== seasons[0] ? (event) => {
                    railRef.current?.scrollTo({
                      x: Math.max(0, event.nativeEvent.layout.x - 48),
                      animated: false,
                    });
                  } : undefined}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={item.name}
                  className="min-h-[44px] justify-center rounded-full border px-4 active:opacity-70 hover:opacity-80"
                  style={{
                    backgroundColor: selected ? accent.rgba(500, 0.15) : "#161A22",
                    borderColor: selected ? accent.rgba(400, 0.5) : "#2A2E38",
                  }}
                  onPress={() => {
                    if (selected) return;
                    Haptics.selectionAsync();
                    setSelection({ number: item.season_number, page: 0 });
                    onRequestSeason(item.season_number);
                  }}
                >
                  <Text
                    className="text-sm font-semibold"
                    style={{ color: selected ? accent.ramp[300] : "#ABB4C5" }}
                  >
                    {item.name}
                  </Text>
                </Pressable>
              );
            })}
          </HorizontalRail>
        </View>
      ) : null}

      <View className="mx-6 mt-4">
        <View className="flex-row items-center gap-3">
          {poster ? (
            <Image
              source={{ uri: poster }}
              recyclingKey={poster}
              style={{ width: 48, height: 72, borderRadius: 8 }}
              contentFit="cover"
            />
          ) : null}
          <View className="flex-1 gap-1.5">
            <View className="flex-row flex-wrap items-center gap-2">
              <Text className="text-base font-bold text-text-primary">{season.name}</Text>
              {imdb?.averageRating != null ? (
                <View className="flex-row items-center gap-1">
                  <ImdbLogo height={12} />
                  <Text className="text-xs font-semibold text-text-secondary">
                    {imdb.averageRating.toFixed(1)}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text className="text-[13px] text-text-secondary">
              {[
                season.air_date?.slice(0, 4),
                isAuthenticated && available.length > 0
                  ? `${watched} of ${available.length} watched`
                  : `${count} ${count === 1 ? "episode" : "episodes"}`,
              ]
                .filter(Boolean)
                .join("  ·  ")}
            </Text>
            {isAuthenticated && available.length > 0 ? (
              <View className="mt-1 h-1 overflow-hidden rounded-full bg-dark-border">
                <View
                  className="h-full rounded-full bg-brand-400"
                  style={{ width: `${(100 * watched) / available.length}%` }}
                />
              </View>
            ) : null}
          </View>
          {isAuthenticated && available.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={seasonAction}
              {...(Platform.OS === "web" ? { title: seasonAction } : {})}
              className="h-11 w-11 items-center justify-center rounded-full bg-dark-elevated active:opacity-60 hover:bg-dark-hover"
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                if (complete) onUnmarkSeasonWatched(number);
                else
                  onMarkSeasonWatched(
                    number,
                    available.map((e) => ({ episodeNumber: e.episodeNumber, title: e.name })),
                  );
              }}
            >
              <Ionicons
                name={complete ? "checkmark-done-circle" : "checkmark-done-circle-outline"}
                size={26}
                color={complete ? accent.ramp[400] : "#ABB4C5"}
              />
            </Pressable>
          ) : null}
        </View>
        {pages > 1 ? (
          <View className="mt-3 flex-row items-center justify-between rounded-xl bg-dark-card">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous episodes"
              disabled={page === 0}
              onPress={() => setSelection({ number, page: page - 1 })}
              className="h-11 w-11 items-center justify-center active:opacity-60"
            >
              <Ionicons
                name="chevron-back"
                size={20}
                color={page === 0 ? "#596172" : accent.ramp[400]}
              />
            </Pressable>
            <Text className="text-sm font-medium tabular-nums text-text-secondary">
              {start + 1}–{end} of {episodes.length}
            </Text>
            {nextIndex >= 0 && nextPage !== page ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Jump to first unwatched episode, E${episodes[nextIndex].episodeNumber}`}
                className="min-h-[44px] justify-center px-2 active:opacity-70"
                onPress={() => setSelection({ number, page: nextPage })}
              >
                <Text className="text-[13px] font-semibold text-brand-300">
                  Go to E{episodes[nextIndex].episodeNumber}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next episodes"
              disabled={page === pages - 1}
              onPress={() => setSelection({ number, page: page + 1 })}
              className="h-11 w-11 items-center justify-center active:opacity-60"
            >
              <Ionicons
                name="chevron-forward"
                size={20}
                color={page === pages - 1 ? "#596172" : accent.ramp[400]}
              />
            </Pressable>
          </View>
        ) : null}

        {!details && state === "error" ? (
          <View className="mt-4 items-start">
            <Text className="text-sm text-text-secondary">
              {seasonLoadErrorByNumber[number] ?? "Couldn't load episodes for this season."}
            </Text>
            <Pressable
              accessibilityRole="button"
              className="min-h-[44px] justify-center"
              onPress={() => onRetrySeason(number)}
            >
              <Text className="font-semibold text-brand-400">Retry</Text>
            </Pressable>
          </View>
        ) : !details && state !== "loaded" ? (
          <View className="mt-4 gap-4" accessibilityLabel="Loading episodes">
            {[0, 1, 2].map((i) => (
              <ShimmerBlock key={i} width="100%" height={62} radius={10} />
            ))}
          </View>
        ) : !episodes.length ? (
          <Text className="mt-4 text-sm text-text-secondary">No episodes found for this season.</Text>
        ) : (
          <View className={wide ? "mt-2 flex-row flex-wrap justify-between" : "mt-2"}>
            {episodes.slice(start, end).map((episode) => {
              const key = `S${number}E${episode.episodeNumber}`;
              const checked = watchedEpisodeSet.has(key);
              const toggleLabel = `${checked ? "Unmark" : "Mark"} ${key} watched`;
              const myRating = myEpisodeRatingMap.get(key)?.rating;
              const rating = ratings.get(episode.episodeNumber);
              const logs = episodeLogCounts?.get(key) ?? 0;
              const date =
                episode.airDate && Number.isFinite(Date.parse(episode.airDate))
                  ? formatAirDate(episode.airDate)
                  : null;
              return (
                <View
                  key={key}
                  className="flex-row items-center border-b border-dark-border/60"
                  style={wide ? { width: "48%" } : undefined}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${key}: ${episode.name}`}
                    accessibilityHint={
                      episodes[nextIndex] === episode ? "First unwatched episode" : undefined
                    }
                    className="flex-1 flex-row items-center gap-3 py-3.5 active:opacity-70 hover:opacity-80"
                    onPress={() => {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                      onSelectEpisode(season.name, number, episode);
                    }}
                  >
                    <View
                      className="items-center justify-center overflow-hidden rounded-lg bg-dark-elevated"
                      style={{ width: "30%", maxWidth: 168, aspectRatio: 16 / 9 }}
                    >
                      {episode.cardStillUri ? (
                        <Image
                          source={{ uri: episode.cardStillUri }}
                          recyclingKey={episode.cardStillUri}
                          contentFit="cover"
                          style={{ width: "100%", height: "100%" }}
                        />
                      ) : (
                        <Ionicons name="tv-outline" size={20} color="#8993A6" />
                      )}
                      {logs >= 2 ? (
                        <Text className="absolute bottom-1 left-1 rounded bg-black/80 px-1 text-xs font-semibold text-white">
                          ×{logs}
                        </Text>
                      ) : null}
                    </View>
                    <View className="flex-1 gap-1">
                      <View className="flex-row flex-wrap items-center gap-1.5">
                        {episodes[nextIndex] === episode ? (
                          <Ionicons
                            name="play"
                            size={12}
                            color={accent.ramp[400]}
                            accessibilityLabel="First unwatched"
                          />
                        ) : null}
                        <Text className="text-xs font-bold text-brand-400">
                          E{String(episode.episodeNumber).padStart(2, "0")}
                        </Text>
                        {date ? (
                          <Text className="text-xs text-text-tertiary">
                            {episode.isAvailable ? date : `Airs ${date}`}
                          </Text>
                        ) : null}
                      </View>
                      <Text className="text-[15px] font-semibold leading-5 text-text-primary">
                        {episode.name}
                      </Text>
                      {myRating != null || rating != null ? (
                        <View className="flex-row flex-wrap items-center gap-1">
                          {myRating != null ? (
                            <>
                              <Ionicons name="star" size={12} color="#FBBF24" />
                              <Text className="mr-1 text-xs font-semibold text-amber-300">
                                {myRating}
                              </Text>
                            </>
                          ) : null}
                          {rating != null ? (
                            <>
                              <ImdbLogo height={11} />
                              <Text className="text-xs font-medium text-text-secondary">
                                {rating.toFixed(1)}
                              </Text>
                            </>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  </Pressable>
                  {isAuthenticated && episode.isAvailable ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={toggleLabel}
                      {...(Platform.OS === "web" ? { title: toggleLabel } : {})}
                      className="h-11 w-11 items-center justify-center active:opacity-60 hover:opacity-80"
                      onPress={() => {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        onToggleEpisode(number, episode);
                      }}
                    >
                      <Ionicons
                        name={checked ? "checkmark-circle" : "ellipse-outline"}
                        size={25}
                        color={checked ? accent.ramp[400] : "#8993A6"}
                      />
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
          </View>
        )}
      </View>
    </View>
  );
}

export const EpisodeGuide = memo(EpisodeGuideComponent);
