import { memo, useMemo, useState } from "react";
import { facetByKey } from "../lib/plotlist/facets";
import { DiscoveryFilters } from "./DiscoveryFilters";
import { SignatureRail, type SignatureRailItem } from "./SignatureRail";

type Shelf = { key: string; title: string; items: SignatureRailItem[] };

// Home already retrieves the personal mix and all three interests together.
// Only mount images and navigation callbacks for the shelf in view.
export const HomePicks = memo(function HomePicks({
  items, rails, personal, accent, index, featureCardWidth, withShowHrefs, onPressItem,
}: {
  items: SignatureRailItem[];
  rails: Shelf[];
  personal: boolean;
  accent: string;
  index?: number;
  featureCardWidth: number;
  withShowHrefs: (items: SignatureRailItem[]) => SignatureRailItem[];
  onPressItem: (item: SignatureRailItem) => void;
}) {
  const [selected, setSelected] = useState("");
  const shelves = useMemo(() => [
    ...(items.length ? [{ key: "", title: "All picks", items }] : []),
    ...rails.filter((rail) => rail.items.length),
  ], [items, rails]);
  const active = shelves.find((shelf) => shelf.key === selected) ?? shelves[0];
  const visible = useMemo(() => active ? withShowHrefs(active.items) : [], [active, withShowHrefs]);
  if (!active) return null;
  const facet = facetByKey(active.key.replace(/^facet:/, ""));
  return (
    <SignatureRail
      index={index}
      kicker={personal ? "Personal" : "Start"}
      title={shelves.length === 1 && facet ? facet.title : personal ? "For you" : "Start here"}
      accent={accent}
      icon="sparkles"
      layout="poster"
      items={visible}
      railKey={active.key}
      actionLabel={facet ? "More" : shelves.length > 1 ? "All interests" : undefined}
      actionHref={facet ? `/facet/${facet.key}` : "/explore"}
      controls={
        <DiscoveryFilters
          accent={accent}
          selected={active.key}
          label="Choose your recommendations"
          choices={shelves}
          onChange={setSelected}
        />
      }
      featureCardWidth={featureCardWidth}
      onPressItem={onPressItem}
    />
  );
});
