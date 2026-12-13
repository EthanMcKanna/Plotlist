import { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

import { useAccent } from "../lib/appearanceStore";
import type { WatchInsightsYearToDate } from "../lib/watchInsights";

// Story-format (9:16) share cards for the "Year so far" flow. Every card is
// designed in a 360×640 coordinate space and scaled by the rendered width, so
// the on-screen preview and the 1080×1920 capture are the same drawing.
export const STORY_CARD_BASE_WIDTH = 360;
export const STORY_CARD_BASE_HEIGHT = 640;

const TEXT_PRIMARY = "#F1F3F7";
const TEXT_SECONDARY = "#ABB4C5";
const TEXT_TERTIARY = "#8993A6";
const CARD_BG = "#0D0F14";

type CardProps = {
  ytd: WatchInsightsYearToDate;
  width: number;
  username?: string | null;
};

function hoursLabel(minutes: number) {
  return minutes < 60 ? `${minutes}m` : `${Math.round(minutes / 60).toLocaleString()}h`;
}

function CardShell({
  width,
  backdrop,
  children,
}: {
  width: number;
  backdrop?: ReactNode;
  children: ReactNode;
}) {
  const u = width / STORY_CARD_BASE_WIDTH;
  return (
    <View
      style={{
        width,
        height: STORY_CARD_BASE_HEIGHT * u,
        backgroundColor: CARD_BG,
        overflow: "hidden",
      }}
    >
      {backdrop}
      <View style={[StyleSheet.absoluteFill, { padding: 24 * u }]}>{children}</View>
    </View>
  );
}

function CardHeader({ u, eyebrow }: { u: number; eyebrow: string }) {
  const accent = useAccent();
  return (
    <View style={{ alignItems: "center", flexDirection: "row", gap: 10 * u, marginTop: 4 * u }}>
      <Image
        source={require("../assets/brand-logo.png")}
        style={{ width: 34 * u, height: 34 * u, borderRadius: 8 * u }}
        contentFit="cover"
        transition={0}
      />
      <Text
        style={{
          color: accent.rgba(300, 0.9),
          fontSize: 16 * u,
          fontWeight: "800",
          letterSpacing: -0.3 * u,
        }}
      >
        {eyebrow}
      </Text>
    </View>
  );
}

function CardFooter({ u, username }: { u: number; username?: string | null }) {
  return (
    <View
      style={{
        alignItems: "center",
        flexDirection: "row",
        justifyContent: "center",
        gap: 6 * u,
      }}
    >
      {username ? (
        <>
          <Text style={{ color: TEXT_SECONDARY, fontSize: 12 * u, fontWeight: "600" }}>
            @{username}
          </Text>
          <Text style={{ color: TEXT_TERTIARY, fontSize: 12 * u }}>·</Text>
        </>
      ) : null}
      <Text style={{ color: TEXT_SECONDARY, fontSize: 12 * u, fontWeight: "700" }}>plotlist.app</Text>
    </View>
  );
}

function PosterArt({
  uri,
  width,
  u,
  style,
}: {
  uri: string | null;
  width: number;
  u: number;
  style?: object;
}) {
  return (
    <View
      style={[
        {
          width,
          height: width * 1.5,
          borderRadius: 12 * u,
          borderCurve: "continuous",
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: "rgba(255,255,255,0.14)",
          backgroundColor: "#1A1F29",
          overflow: "hidden",
        },
        style,
      ]}
    >
      {uri ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={0}
        />
      ) : (
        <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
          <Ionicons name="film-outline" size={width * 0.24} color="#5E6575" />
        </View>
      )}
    </View>
  );
}

function StatBlock({ u, value, label }: { u: number; value: string; label: string }) {
  return (
    <View style={{ alignItems: "flex-start", flex: 1, gap: 4 * u }}>
      <Text
        style={{
          color: TEXT_PRIMARY,
          fontSize: 22 * u,
          fontWeight: "800",
          fontVariant: ["tabular-nums"],
        }}
      >
        {value}
      </Text>
      <Text style={{ color: TEXT_TERTIARY, fontSize: 12 * u, fontWeight: "600" }}>{label}</Text>
    </View>
  );
}

// Fixed story canvas. The artwork stays inside the capture bounds even
// with just one show.
export function YearHeroCard({ ytd, width, username }: CardProps) {
  const u = width / STORY_CARD_BASE_WIDTH;
  const posters = ytd.topShows.filter((show) => show.posterUrl).slice(0, 3);
  // html2canvas ignores object-fit. Give the covers their actual aspect
  // ratio, then crop each one in its own column on every platform.
  const columns = Math.max(1, posters.length);
  const coverWidth = Math.max(245 / 1.5, (360 - (columns - 1) * 4) / columns) * u;
  return (
    <CardShell
      width={width}
      backdrop={
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 92 * u,
            height: 245 * u,
            flexDirection: "row",
            gap: 4 * u,
          }}
        >
          {posters.map((show) => (
            <View
              key={show.showId}
              style={{ flex: 1, overflow: "hidden", alignItems: "center", justifyContent: "center" }}
            >
              <Image
                source={{ uri: show.posterUrl! }}
                style={{ width: coverWidth, height: coverWidth * 1.5 }}
                contentFit="cover"
                transition={0}
              />
            </View>
          ))}
          <LinearGradient
            style={StyleSheet.absoluteFill}
            locations={[0, 0.54, 1]}
            colors={["transparent", "rgba(13,15,20,0.12)", CARD_BG]}
          />
        </View>
      }
    >
      <CardHeader u={u} eyebrow={`${ytd.year} so far`} />
      <View style={{ flex: 1 }} />
      <View style={{ alignItems: "flex-start" }}>
        <Text
          adjustsFontSizeToFit
          numberOfLines={1}
          style={{
            color: TEXT_PRIMARY,
            fontSize: (ytd.episodes > 9999 ? 64 : 88) * u,
            fontWeight: "900",
            fontVariant: ["tabular-nums"],
            letterSpacing: -2 * u,
          }}
        >
          {ytd.episodes.toLocaleString()}
        </Text>
        <Text
          style={{
            color: TEXT_SECONDARY,
            fontSize: 15 * u,
            fontWeight: "600",
            marginTop: -2 * u,
          }}
        >
          {ytd.episodes === 1 ? "episode watched" : "episodes watched"}
        </Text>
      </View>
      <View
        style={{
          borderColor: "rgba(255,255,255,0.1)",
          borderTopWidth: StyleSheet.hairlineWidth,
          flexDirection: "row",
          marginTop: 26 * u,
          paddingTop: 18 * u,
          marginBottom: 22 * u,
        }}
      >
        <StatBlock u={u} value={hoursLabel(ytd.minutes)} label="watched" />
        <StatBlock u={u} value={ytd.shows.toLocaleString()} label="shows" />
        <StatBlock u={u} value={ytd.activeDays.toLocaleString()} label="active days" />
      </View>
      <CardFooter u={u} username={username} />
    </CardShell>
  );
}

// Full-bleed key art, with space for long titles above the viewing record.
export function TopShowCard({ ytd, width, username }: CardProps) {
  const accent = useAccent();
  const u = width / STORY_CARD_BASE_WIDTH;
  const show = ytd.topShows[0];
  if (!show) return null;
  const binge = ytd.biggestBinge;
  const bingeDays = binge ? (binge.days === 1 ? "one day" : `${binge.days} days`) : null;

  return (
    <CardShell
      width={width}
      backdrop={
        show.posterUrl ? (
          <>
            <Image
              source={{ uri: show.posterUrl }}
              style={{ width, height: width * 1.5 }}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={0}
            />
            <LinearGradient
              colors={["#0D0F14", "transparent", "rgba(13,15,20,0.15)", CARD_BG]}
              locations={[0, 0.23, 0.4, 0.71]}
              style={StyleSheet.absoluteFill}
            />
          </>
        ) : undefined
      }
    >
      <CardHeader u={u} eyebrow={`Most watched in ${ytd.year}`} />
      <View style={{ flex: 1, justifyContent: "flex-end", paddingBottom: 44 * u }}>
        <Text
          numberOfLines={3}
          adjustsFontSizeToFit
          style={{
            color: TEXT_PRIMARY,
            fontSize: ((show.title?.length ?? 0) > 32 ? 27 : 34) * u,
            lineHeight: ((show.title?.length ?? 0) > 32 ? 30 : 37) * u,
            fontWeight: "900",
            letterSpacing: -0.5 * u,
            marginTop: 22 * u,
            textAlign: "left",
          }}
        >
          {show.title ?? "Unknown show"}
        </Text>
        <Text
          style={{
            color: accent.ramp[400],
            fontSize: 14.5 * u,
            fontWeight: "700",
            fontVariant: ["tabular-nums"],
            marginTop: 6 * u,
          }}
        >
          {show.episodes.toLocaleString()} {show.episodes === 1 ? "episode" : "episodes"} ·{" "}
          {hoursLabel(show.minutes)}
        </Text>
        {binge ? (
          <View
            style={{
              alignItems: "center",
              borderTopWidth: 1,
              borderColor: "rgba(255,255,255,0.16)",
              flexDirection: "row",
              gap: 7 * u,
              marginTop: 18 * u,
              paddingTop: 14 * u,
            }}
          >
            <Ionicons name="flame" size={13 * u} color="#F59E0B" />
            <Text
              numberOfLines={2}
              style={{ flex: 1, color: TEXT_SECONDARY, fontSize: 13 * u, fontWeight: "600" }}
            >
              {binge.showId === show.showId
                ? `Biggest binge · ${binge.episodes} episodes in ${bingeDays}`
                : `Biggest binge · ${binge.episodes} episodes of ${binge.title ?? "one show"} in ${bingeDays}`}
            </Text>
          </View>
        ) : null}
      </View>
      <CardFooter u={u} username={username} />
    </CardShell>
  );
}

// Genre story with ranked runners-up.
export function TopGenreCard({ ytd, width, username }: CardProps) {
  const accent = useAccent();
  const u = width / STORY_CARD_BASE_WIDTH;
  const genre = ytd.topGenres[0];
  if (!genre) return null;
  const runnersUp = ytd.topGenres.slice(1);
  const covers = genre.posterUrls.slice(0, 3);
  return (
    <CardShell width={width}>
      <CardHeader u={u} eyebrow={`Top genre in ${ytd.year}`} />
      <View style={{ flex: 1, justifyContent: "center" }}>
        {covers.length > 0 && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 * u }}>
            {covers.map((uri, index) => (
              <PosterArt
                key={index}
                uri={uri}
                width={(covers.length === 1 ? 146 : covers.length === 2 ? 132 : 98) * u}
                u={u}
              />
            ))}
          </View>
        )}
        <Text
          numberOfLines={2}
          adjustsFontSizeToFit
          style={{
            color: TEXT_PRIMARY,
            fontSize: 40 * u,
            fontWeight: "900",
            letterSpacing: -1 * u,
            marginTop: 26 * u,
            maxWidth: 300 * u,
            textAlign: "left",
          }}
        >
          {genre.label}
        </Text>
        <Text
          style={{
            color: accent.ramp[400],
            fontSize: 14.5 * u,
            fontWeight: "700",
            fontVariant: ["tabular-nums"],
            marginTop: 8 * u,
          }}
        >
          {hoursLabel(genre.minutes)} watched this year
        </Text>
        {runnersUp.length > 0 ? (
          <View style={{ gap: 8 * u, marginTop: 24 * u }}>
            {runnersUp.map((entry, index) => (
              <View
                key={entry.genreId}
                style={{ alignItems: "center", flexDirection: "row", gap: 8 * u }}
              >
                <Text
                  style={{
                    color: TEXT_TERTIARY,
                    fontSize: 12 * u,
                    fontVariant: ["tabular-nums"],
                    fontWeight: "800",
                    width: 14 * u,
                  }}
                >
                  {index + 2}
                </Text>
                <Text style={{ flex: 1, color: TEXT_SECONDARY, fontSize: 13 * u, fontWeight: "600" }}>
                  {entry.label}
                </Text>
                <Text
                  style={{
                    color: TEXT_TERTIARY,
                    fontSize: 12 * u,
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  {hoursLabel(entry.minutes)}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
      <CardFooter u={u} username={username} />
    </CardShell>
  );
}
