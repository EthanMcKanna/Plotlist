import { facetByKey, type FacetDef } from "./facets";

type Assignment = { key: string; score: number };

// A common country or format is a useful tie-breaker, but much weaker
// evidence of a similar story than a shared theme, mood or subgenre.
export function relatedEvidence(source: Assignment[], neighbor: Assignment[]) {
  // Missing assignments get no boost. Omitting the affinity for individual
  // neighbors would otherwise give those rows a larger vector coefficient.
  if (!source.length || !neighbor.length) return { keys: [], affinity: 0 };
  const matches: { key: string; strength: number }[] = [];
  for (const candidate of neighbor) {
    const index = source.findIndex(({ key }) => key === candidate.key);
    if (index < 0) continue;
    const facet = facetByKey(candidate.key);
    if (!facet) continue;
    const weight = facet.group === "origin" ? 0.35 : facet.group === "format" ? 0.55 : 1;
    const strength = source[index].score * candidate.score * weight / (1 + 0.08 * index);
    if (strength > 0) matches.push({ key: candidate.key, strength });
  }
  matches.sort((a, b) => b.strength - a.strength || a.key.localeCompare(b.key));
  return {
    keys: matches.slice(0, 3).map(({ key }) => key),
    affinity: Math.min(1, (matches[0]?.strength ?? 0) + 0.28 * (matches[1]?.strength ?? 0)),
  };
}

export type DiscoveryChoice = Pick<FacetDef, "key" | "title"> & { count?: number };

// Only offer refinements with actual results. Favor those shared by
// highly ranked picks, skipping labels that would show the same list.
export function discoveryChoices(
  rows: readonly { facetKeys?: readonly string[] }[],
  minimum: number,
  limit: number,
): DiscoveryChoice[] {
  const groups = new Map<string, { facet: FacetDef; indices: Set<number>; weight: number }>();
  rows.forEach((row, index) => {
    row.facetKeys?.forEach((key, rank) => {
      const facet = facetByKey(key);
      if (!facet) return;
      const group = groups.get(key) ?? { facet, indices: new Set<number>(), weight: 0 };
      if (group.indices.has(index)) return;
      group.indices.add(index);
      group.weight += 1 / (1 + rank * 0.25 + index * 0.04);
      groups.set(key, group);
    });
  });
  const candidates = [...groups.values()]
    .filter(({ indices }) => indices.size >= minimum && indices.size < rows.length)
    .sort((a, b) => b.weight - a.weight || a.facet.key.localeCompare(b.facet.key));
  const picked: typeof candidates = [];
  for (const candidate of candidates) {
    const redundant = picked.some(({ indices }) => {
      let common = 0;
      for (const i of candidate.indices) if (indices.has(i)) common++;
      return common >= 0.85 * Math.max(indices.size, candidate.indices.size);
    });
    if (!redundant) picked.push(candidate);
    if (picked.length === limit) break;
  }
  return picked.map(({ facet, indices }) => ({ key: facet.key, title: facet.title, count: indices.size }));
}
