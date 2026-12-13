import { memo, useCallback, useMemo } from "react";

import { seedShowPreview } from "../lib/showPreview";
import { SignatureRail, type SignatureRailItem } from "./SignatureRail";
import type {
  SearchDiscoverItem,
  SearchDiscoverSection,
} from "../lib/searchDiscover";

type SearchDiscoveryRailProps<Item extends SearchDiscoverItem> = {
  index?: number;
  section: SearchDiscoverSection<Item>;
  accent: string;
  onPressItem: (item: Item) => void;
  actionLabel?: string;
  onAction?: () => void;
};

function getSearchDiscoveryItemKey(item: SearchDiscoverItem, index: number) {
  if (item.externalSource && item.externalId !== undefined && item.externalId !== null) {
    return `${item.externalSource}:${item.externalId}`;
  }
  if (item.externalId !== undefined && item.externalId !== null) {
    return String(item.externalId);
  }
  return `${item.title ?? "show"}:${item.year ?? "unknown"}:${index}`;
}

// Thin adapter over the home SignatureRail so search discovery sections share
// the exact rail treatment as home: clean title header (no icon chip) and
// pure poster cards (no title/dot/year caption under the artwork).
function SearchDiscoveryRailInner<Item extends SearchDiscoverItem>({
  index,
  section,
  accent,
  onPressItem,
  actionLabel,
  onAction,
}: SearchDiscoveryRailProps<Item>) {
  const { railItems, itemByKey } = useMemo(() => {
    const byKey = new Map<string, Item>();
    const items: SignatureRailItem[] = section.items.map((item, itemIndex) => {
      const key = getSearchDiscoveryItemKey(item, itemIndex);
      byKey.set(key, item);
      const title = item.title?.trim() || "Unknown";
      const { showId } = item;
      return {
        key,
        title,
        href: showId ? `/show/${showId}` : undefined,
        onLinkPress: showId ? () => seedShowPreview(showId, { ...item, title }) : undefined,
        posterUrl: item.posterUrl ?? null,
        year: item.year ?? null,
      };
    });
    return { railItems: items, itemByKey: byKey };
  }, [section.items]);

  const handlePressRailItem = useCallback(
    (railItem: SignatureRailItem) => {
      const original = itemByKey.get(railItem.key);
      if (original) {
        onPressItem(original);
      }
    },
    [itemByKey, onPressItem],
  );

  if (railItems.length === 0) return null;

  return (
    <SignatureRail
      index={index}
      kicker="Discover"
      title={section.label}
      accent={accent}
      layout="poster"
      items={railItems}
      featureCardWidth={280}
      limit={railItems.length}
      actionLabel={actionLabel}
      onAction={onAction}
      onPressItem={handlePressRailItem}
    />
  );
}

// memo() erases the generic signature, so cast back to the inner type.
export const SearchDiscoveryRail = memo(
  SearchDiscoveryRailInner,
) as typeof SearchDiscoveryRailInner;
