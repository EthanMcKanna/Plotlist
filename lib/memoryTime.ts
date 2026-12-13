// Shared by history search and its time chips. Matching a phrase on tap and
// matching it on the server must agree, including the local calendar day.
export const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_UTC_OFFSET_MINUTES = 14 * 60;

export type MemoryTimeWindow = {
  startMs: number;
  endMs: number; // exclusive
  label: string;
};

// Local-time view: shift by the user's offset, then use UTC accessors —
// mirrors lib/watchInsights.ts.
export function localDate(timestamp: number, offsetMinutes: number): Date {
  return new Date(timestamp + offsetMinutes * 60_000);
}

export function clampOffset(value: number | null | undefined): number {
  const offset = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : 0;
  return Math.max(-MAX_UTC_OFFSET_MINUTES, Math.min(MAX_UTC_OFFSET_MINUTES, offset));
}

// A local wall-clock (year, monthIndex, day) → the UTC epoch of that local
// instant (start of day), given the user's offset.
function localStartMs(year: number, monthIndex: number, day: number, offsetMinutes: number) {
  return Date.UTC(year, monthIndex, day) - offsetMinutes * 60_000;
}

const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
] as const;

const SEASONS: Record<string, { startMonth: number; months: number }> = {
  // Northern-hemisphere meteorological seasons; winter belongs to the year it
  // starts in (winter 2025 = Dec 2025 – Feb 2026).
  winter: { startMonth: 11, months: 3 },
  spring: { startMonth: 2, months: 3 },
  summer: { startMonth: 5, months: 3 },
  fall: { startMonth: 8, months: 3 },
  autumn: { startMonth: 8, months: 3 },
};

type WindowMatch = { pattern: RegExp; window: MemoryTimeWindow };

function buildWindowMatchers(now: number, offsetMinutes: number): WindowMatch[] {
  const local = localDate(now, offsetMinutes);
  const year = local.getUTCFullYear();
  const monthIndex = local.getUTCMonth();
  const matchers: WindowMatch[] = [];
  const start = (y: number, m: number, d = 1) => localStartMs(y, m, d, offsetMinutes);

  // Seasons: "last winter" / "this past summer" / "over the fall" → the most
  // recent occurrence that has started. The temporal qualifier is required —
  // a bare season name is usually a content description ("cozy winter show"),
  // not a time reference.
  for (const [name, season] of Object.entries(SEASONS)) {
    let startYear = year;
    if (season.startMonth > monthIndex) startYear -= 1;
    let startMs = start(startYear, season.startMonth);
    let endMs = start(startYear, season.startMonth + season.months);
    // "Last <season>" while inside that season points at the previous one.
    const insideNow = now >= startMs && now < endMs;
    if (insideNow) {
      startYear -= 1;
      startMs = start(startYear, season.startMonth);
      endMs = start(startYear, season.startMonth + season.months);
    }
    matchers.push({
      pattern: new RegExp(
        `\\b(?:last|this past|this|over the|during the|back in the)\\s+${name}\\b`,
        "i",
      ),
      window: { startMs, endMs, label: `${name} ${startYear}` },
    });
  }

  // Month names: "last march" / "in march" → most recent occurrence that has
  // started (current month counts).
  MONTH_NAMES.forEach((name, index) => {
    const startYear = index > monthIndex ? year - 1 : year;
    matchers.push({
      pattern: new RegExp(`\\b(?:last|this past|in|during|back in)\\s+${name}\\b`, "i"),
      window: {
        startMs: start(startYear, index),
        endMs: start(startYear, index + 1),
        label: `${name.charAt(0).toUpperCase()}${name.slice(1)} ${startYear}`,
      },
    });
  });

  // Holidays: most recent mid-December → early January span.
  const holidayYear = monthIndex === 11 ? year : year - 1;
  matchers.push({
    pattern: /\b(?:(?:over|during|around|at|for)\s+)?(?:the\s+)?(?:holidays|christmas(?:\s+break)?|new\s+year(?:'?s)?(?:\s+eve)?)\b/i,
    window: {
      startMs: start(holidayYear, 11, 15),
      endMs: start(holidayYear + 1, 0, 8),
      label: `the ${holidayYear} holidays`,
    },
  });

  // Calendar units. Weeks run Monday through Sunday in the viewer's local time.
  const today = start(year, monthIndex, local.getUTCDate());
  const tomorrow = today + MS_PER_DAY;
  const week = today - ((local.getUTCDay() + 6) % 7) * MS_PER_DAY;
  matchers.push(
    {
      pattern: /\blast\s+year\b/i,
      window: { startMs: start(year - 1, 0), endMs: start(year, 0), label: `${year - 1}` },
    },
    {
      pattern: /\bthis\s+year\b/i,
      window: { startMs: start(year, 0), endMs: tomorrow, label: `${year}` },
    },
    {
      pattern: /\blast\s+month\b/i,
      window: {
        startMs: start(year, monthIndex - 1),
        endMs: start(year, monthIndex),
        label: "last month",
      },
    },
    {
      pattern: /\bthis\s+month\b/i,
      window: {
        startMs: start(year, monthIndex),
        endMs: tomorrow,
        label: "this month",
      },
    },
    {
      pattern: /\blast\s+week\b/i,
      window: { startMs: week - 7 * MS_PER_DAY, endMs: week, label: "last week" },
    },
    {
      pattern: /\bthis\s+week\b/i,
      window: { startMs: week, endMs: tomorrow, label: "this week" },
    },
    {
      pattern: /\byesterday\b/i,
      window: { startMs: today - MS_PER_DAY, endMs: today, label: "yesterday" },
    },
    {
      pattern: /\btoday\b/i,
      window: { startMs: today, endMs: tomorrow, label: "today" },
    },
    {
      pattern: /\b(?:recently|lately|the\s+other\s+day|a\s+few\s+weeks\s+ago)\b/i,
      window: { startMs: now - 60 * MS_PER_DAY, endMs: tomorrow, label: "recently" },
    },
  );

  return matchers;
}

const YEAR_PATTERN = /\b(?:in|during|back in|from)\s+((?:19[89]|20[0-4])\d)\b/i;
const MONTH_YEAR_PATTERN = new RegExp(
  `\\b(?:(?:in|during|back in|from)\\s+)?(${MONTH_NAMES.join("|")})\\s+((?:19[89]|20[0-4])\\d)\\b`,
  "i",
);

export function matchMemoryTime(text: string, now: number, offsetMinutes: number) {
  const month = text.match(MONTH_YEAR_PATTERN);
  if (month) {
    const index = MONTH_NAMES.findIndex((name) => name === month[1].toLowerCase());
    const year = Number(month[2]);
    return {
      phrase: month[0],
      window: {
        startMs: localStartMs(year, index, 1, offsetMinutes),
        endMs: localStartMs(year, index + 1, 1, offsetMinutes),
        label: `${MONTH_NAMES[index][0].toUpperCase()}${MONTH_NAMES[index].slice(1)} ${year}`,
      },
    };
  }
  // Require a preposition so a title like "1899" is never a year filter.
  const yearMatch = text.match(YEAR_PATTERN);
  if (yearMatch) {
    const year = Number(yearMatch[1]);
    return {
      phrase: yearMatch[0],
      window: {
        startMs: localStartMs(year, 0, 1, offsetMinutes),
        endMs: localStartMs(year + 1, 0, 1, offsetMinutes),
        label: String(year),
      },
    };
  }
  for (const matcher of buildWindowMatchers(now, offsetMinutes)) {
    const match = text.match(matcher.pattern);
    if (match) return { phrase: match[0], window: matcher.window };
  }
  return null;
}

// A second tap clears the period. Picking a different chip edits the same
// phrase in place so the old period never leaks into the text embedding.
export const MEMORY_TIME_TOKENS = ["last winter", "last month", "last year", "recently"] as const;
export function toggleMemoryTime(current: string, token: typeof MEMORY_TIME_TOKENS[number]) {
  const text = current.trim();
  const phrase = matchMemoryTime(text, Date.now(), 0)?.phrase;
  const next = phrase
    ? text.replace(phrase, phrase.toLowerCase() === token ? "" : token)
    : text.replace(/([?!.]*)$/, ` ${token}$1`);
  const cleaned = next.replace(/\s+/g, " ").replace(/\s+([,.!?])/g, "$1").trim();
  return cleaned.length <= 300 ? cleaned : current;
}
