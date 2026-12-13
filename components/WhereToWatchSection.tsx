import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { Pressable, Text, View } from "react-native";

export type WhereToWatchProvider = {
  id?: string;
  key?: string;
  name: string;
  logoUrl?: string | null;
  deepLinkUrl?: string | null;
  source?: "original" | "subscription" | "free" | string | null;
};

type Props = {
  /** Resolved providers from `shows:getExtendedDetails` (already canonical). */
  providers: WhereToWatchProvider[] | null | undefined;
  /** False while extended details are still loading — the section stays hidden. */
  loaded: boolean;
  onPressProvider: (provider: WhereToWatchProvider) => void;
};

// The show page's WHERE TO WATCH section. Providers arrive pre-resolved by
// lib/watchProviders (subscription + free services only), so an empty list
// means "nothing qualifies" and we say so instead of hiding the section or
// padding it with rent/buy stores.
export function WhereToWatchSection({ providers, loaded, onPressProvider }: Props) {
  if (!loaded) return null;
  const list = Array.isArray(providers)
    ? providers.filter((provider) => typeof provider?.name === "string" && provider.name.trim())
    : [];

  return (
    <View className="mt-8 px-6" testID="where-to-watch">
      <View className="mb-3">
        <Text accessibilityRole="header" className="text-xl font-bold tracking-tight text-text-primary">
          Where to Watch
        </Text>
        <Text className="mt-2 text-sm text-text-secondary">
          {list.length > 0
            ? "Streaming in the US with a subscription or for free."
            : "Not streaming in the US right now."}
        </Text>
      </View>

      {list.map((provider) => (
        <Pressable
          key={provider.key ?? provider.id ?? provider.name}
          testID={`where-to-watch-${provider.key ?? provider.id ?? provider.name}`}
          disabled={!provider.deepLinkUrl}
          accessibilityRole={provider.deepLinkUrl ? "link" : "text"}
          onPress={() => onPressProvider(provider)}
          className="min-h-[58px] flex-row items-center gap-3 border-t border-dark-border/70 py-2.5 active:opacity-70"
        >
          {provider.logoUrl ? (
            <Image
              source={{ uri: provider.logoUrl }}
              style={{ width: 36, height: 36, borderRadius: 8 }}
              contentFit="cover"
            />
          ) : (
            <Ionicons name="play-circle-outline" size={32} color="#9BA1B0" />
          )}
          <Text className="flex-1 text-base font-semibold text-text-primary">{provider.name}</Text>
          {provider.source === "free" && (
            <Text className="text-sm font-medium text-brand-300">Free</Text>
          )}
          {provider.deepLinkUrl && (
            <Ionicons
              name="arrow-up-outline"
              style={{ transform: [{ rotate: "45deg" }] }}
              size={19}
              color="#BBC3CF"
            />
          )}
        </Pressable>
      ))}

      <Text className="mt-3 text-xs text-text-tertiary">Availability data by JustWatch.</Text>
    </View>
  );
}
