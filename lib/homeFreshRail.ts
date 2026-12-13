import {
  getHomeSignalReleaseDistanceDays,
  hasExplicitCurrentHomeSignal,
  hasReleaseWindowHomeSignal,
} from "./homeCurrentSignal";
import {
  getHomeRailIdentityKeys,
  getHomeRailTitleKey,
  type HomeRailIdentityItem,
} from "./homeRailIdentity";

export type HomeFreshRailRankItem = {
  releaseDate?: string | null;
  signal?: string | null;
  homeSignal?: string | null;
  homeScore?: number | null;
  year?: number | null;
};

export type HomeVisibleFreshRailItem = HomeRailIdentityItem & HomeFreshRailRankItem;

export type HomeFreshRailTopUpRoom<T extends HomeVisibleFreshRailItem> = {
  items: T[];
};

const PREVIEWED_FRESH_RAIL_SCORE_PENALTY = 90;

function getFreshRailReleaseScore(
  show: HomeFreshRailRankItem,
  now?: Date | string | number,
) {
  if (!hasReleaseWindowHomeSignal(show)) return 0;
  const distance = getHomeSignalReleaseDistanceDays(show, now);
  if (distance === null) {
    return hasExplicitCurrentHomeSignal(show, { now }) ? 54 : 0;
  }
  if (distance >= -3 && distance <= 3) {
    return 220 - Math.abs(distance) * 8;
  }
  if (distance >= -10 && distance < -3) {
    return 164 - Math.abs(distance) * 3;
  }
  if (distance > 3 && distance <= 14) {
    return 150 - distance * 4;
  }
  if (distance >= -21 && distance < -10) {
    return 102 - Math.abs(distance) * 2;
  }
  if (distance > 14 && distance <= 45) {
    return 76 - distance;
  }
  if (distance >= -90 && distance < -21) return 30 + distance / 4;
  return -Math.abs(distance);
}

export function sortFreshRailItemsByReleaseProximity<
  T extends HomeFreshRailRankItem,
>(
  items: T[],
  now?: Date | string | number,
) {
  return items
    .map((item, index) => ({
      item,
      index,
      score: getFreshRailReleaseScore(item, now),
    }))
    .sort((left, right) => {
      const scoreDelta = right.score - left.score;
      if (scoreDelta !== 0) return scoreDelta;
      const homeScoreDelta =
        (right.item.homeScore ?? 0) - (left.item.homeScore ?? 0);
      if (homeScoreDelta !== 0) return homeScoreDelta;
      return left.index - right.index;
    })
    .map(({ item }) => item);
}

function isPreviewedFreshRailItem(
  item: HomeRailIdentityItem,
  previewKeys: Set<string>,
) {
  return getHomeRailIdentityKeys(item).some((key) => previewKeys.has(key));
}

function getVisibleFreshRailScore(
  item: HomeVisibleFreshRailItem,
  previewKeys: Set<string>,
  titleCounts: Map<string, number>,
  maxTitleAppearances: number,
  now?: Date | string | number,
) {
  const titleKey = getHomeRailTitleKey(item.title);
  const titleCount = titleKey ? titleCounts.get(titleKey) ?? 0 : 0;
  const previewPenalty =
    isPreviewedFreshRailItem(item, previewKeys) ||
    (titleKey && titleCount >= maxTitleAppearances)
    ? PREVIEWED_FRESH_RAIL_SCORE_PENALTY
    : 0;
  return getFreshRailReleaseScore(item, now) - previewPenalty;
}

function isOpeningRepeatFreshRailItem(
  item: HomeVisibleFreshRailItem,
  previewKeys: Set<string>,
  titleCounts: Map<string, number>,
  maxTitleAppearances: number,
) {
  const titleKey = getHomeRailTitleKey(item.title);
  const titleCount = titleKey ? titleCounts.get(titleKey) ?? 0 : 0;
  return (
    isPreviewedFreshRailItem(item, previewKeys) ||
    Boolean(titleKey && titleCount >= maxTitleAppearances)
  );
}

function sortVisibleFreshRailItems<T extends HomeVisibleFreshRailItem>(
  items: T[],
  previewKeys: Set<string>,
  precedingItems: HomeRailIdentityItem[],
  maxAppearances: number,
  now?: Date | string | number,
) {
  const titleCounts = getFreshRailTitleAppearanceCounts(precedingItems);
  const maxTitleAppearances = Math.max(1, Math.floor(maxAppearances));
  return items
    .map((item, index) => ({
      item,
      index,
      isOpeningRepeat: isOpeningRepeatFreshRailItem(
        item,
        previewKeys,
        titleCounts,
        maxTitleAppearances,
      ),
      score: getVisibleFreshRailScore(
        item,
        previewKeys,
        titleCounts,
        maxTitleAppearances,
        now,
      ),
    }))
    .sort((left, right) => {
      if (left.isOpeningRepeat !== right.isOpeningRepeat) {
        return left.isOpeningRepeat ? 1 : -1;
      }

      const scoreDelta = right.score - left.score;
      if (scoreDelta !== 0) return scoreDelta;
      const homeScoreDelta =
        (right.item.homeScore ?? 0) - (left.item.homeScore ?? 0);
      if (homeScoreDelta !== 0) return homeScoreDelta;
      return left.index - right.index;
    })
    .map(({ item }) => item);
}

function getFreshRailTitleAppearanceCounts(items: HomeRailIdentityItem[]) {
  const counts = new Map<string, number>();
  items.forEach((item) => {
    const titleKey = getHomeRailTitleKey(item.title);
    if (!titleKey) return;
    counts.set(titleKey, (counts.get(titleKey) ?? 0) + 1);
  });
  return counts;
}

function selectVisibleFreshRailItems<T extends HomeVisibleFreshRailItem>(
  items: T[],
  minimumRemaining: number,
  limit = items.length,
) {
  const selectedKeys = new Set<string>();
  const selected: T[] = [];

  items.forEach((item) => {
    if (selected.length >= limit) return;
    const identityKeys = getHomeRailIdentityKeys(item);
    if (identityKeys.some((key) => selectedKeys.has(key))) return;
    identityKeys.forEach((key) => selectedKeys.add(key));
    selected.push(item);
  });

  return selected.length >= minimumRemaining ? selected : [];
}

export function buildFreshRailRoomTopUpItems<T extends HomeVisibleFreshRailItem>(
  rooms: HomeFreshRailTopUpRoom<T>[],
  limit = rooms.reduce((count, room) => count + room.items.length, 0),
) {
  const selectedKeys = new Set<string>();
  const selected: T[] = [];

  rooms.forEach((room) => {
    room.items.forEach((item) => {
      if (selected.length >= limit) return;
      if (!hasReleaseWindowHomeSignal(item)) return;
      const identityKeys = getHomeRailIdentityKeys(item);
      if (identityKeys.some((key) => selectedKeys.has(key))) return;
      identityKeys.forEach((key) => selectedKeys.add(key));
      selected.push(item);
    });
  });

  return selected;
}

export function buildVisibleFreshRailItems<T extends HomeVisibleFreshRailItem>({
  items,
  previewKeys,
  precedingItems,
  maxTitleAppearances,
  minimumRemaining,
  distinctFloor = minimumRemaining,
  maxTotalAppearances = Number.POSITIVE_INFINITY,
  limit,
  now,
}: {
  items: T[];
  previewKeys: Set<string>;
  precedingItems: HomeRailIdentityItem[];
  maxTitleAppearances: number;
  minimumRemaining: number;
  /**
   * Keep only unpreviewed titles while at least this many remain; below it,
   * previewed titles fill in behind them. Defaults to `minimumRemaining`.
   */
  distinctFloor?: number;
  /**
   * Hard ceiling on how many times a title may appear across the surface
   * (preceding items plus this rail); titles already at it never fill in.
   */
  maxTotalAppearances?: number;
  limit?: number;
  now?: Date | string | number;
}) {
  const normalizedLimit =
    typeof limit === "number" && Number.isFinite(limit)
      ? Math.max(0, Math.floor(limit))
      : items.length;
  const titleCounts = getFreshRailTitleAppearanceCounts(precedingItems);
  const normalizedMaxTitleAppearances = Math.max(
    1,
    Math.floor(maxTitleAppearances),
  );
  const candidates = sortVisibleFreshRailItems(
    items,
    previewKeys,
    precedingItems,
    maxTitleAppearances,
    now,
  );
  const unpreviewedCandidates = candidates.filter(
    (item) =>
      !isOpeningRepeatFreshRailItem(
        item,
        previewKeys,
        titleCounts,
        normalizedMaxTitleAppearances,
      ),
  );
  const unpreviewed = selectVisibleFreshRailItems(
    unpreviewedCandidates,
    minimumRemaining,
    normalizedLimit,
  );

  if (unpreviewed.length >= Math.max(minimumRemaining, distinctFloor)) {
    return unpreviewed;
  }

  return selectVisibleFreshRailItems(
    candidates.filter((item) => {
      const titleKey = getHomeRailTitleKey(item.title);
      const titleCount = titleKey ? titleCounts.get(titleKey) ?? 0 : 0;
      return titleCount < maxTotalAppearances;
    }),
    minimumRemaining,
    normalizedLimit,
  );
}
