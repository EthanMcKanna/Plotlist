import { ReadingHeader } from "../../components/ReadingHeader";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { router } from "expo-router";
import * as Haptics from "expo-haptics";

import { PrimaryButton } from "../../components/PrimaryButton";
import { Screen } from "../../components/Screen";
import { useAccent } from "../../lib/appearanceStore";
import { api } from "../../lib/plotlist/api";
import { useMutation, useQuery } from "../../lib/plotlist/react";
import {
  STREAMING_PROVIDER_OPTIONS,
  normalizeStreamingProviderKeys,
} from "../../lib/streamingProviders";

export default function StreamingServicesScreen() {
  const accent = useAccent();
  const me = useQuery(api.users.me);
  const updateProfile = useMutation(api.users.updateProfile);

  const savedKeys = useMemo(
    () => normalizeStreamingProviderKeys(me?.streamingProviders),
    [me?.streamingProviders],
  );
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (me && selected === null) {
      setSelected(new Set(savedKeys));
    }
  }, [me, savedKeys, selected]);

  const selectedKeys = useMemo(
    () =>
      selected
        ? STREAMING_PROVIDER_OPTIONS.map((option) => option.key).filter((key) => selected.has(key))
        : savedKeys,
    [savedKeys, selected],
  );
  const isDirty = selected !== null && selectedKeys.join(",") !== savedKeys.join(",");

  const toggle = (key: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSelected((previous) => {
      const next = new Set(previous ?? savedKeys);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const save = async () => {
    if (saving || !isDirty) return;
    setSaving(true);
    try {
      await updateProfile({ streamingProviders: selectedKeys });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch (error) {
      console.warn("Failed to save streaming services", error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen>
      <ReadingHeader title="My services" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 24 }}>
        <Text className="mb-5 mt-2 text-base leading-6 text-text-secondary">
          Choose the services you use for recommendations on Home and Search. Leave them all unchecked
          to see everything.
        </Text>
        {STREAMING_PROVIDER_OPTIONS.map((option) => {
          const isOn = selected ? selected.has(option.key) : savedKeys.includes(option.key);
          return (
            <Pressable
              key={option.key}
              onPress={() => toggle(option.key)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isOn }}
              accessibilityLabel={option.label}
              disabled={saving || selected === null}
              className="min-h-[64px] flex-row items-center gap-4 border-t border-dark-border/70 py-3 active:opacity-65"
            >
              <Image
                source={{ uri: option.logoUrl }}
                style={{ borderRadius: 8, height: 40, width: 40 }}
                contentFit="cover"
              />
              <Text className="flex-1 text-[17px] font-medium text-text-primary">{option.label}</Text>
              <View
                className="h-6 w-6 items-center justify-center rounded-full"
                style={{
                  backgroundColor: isOn ? accent.ramp[500] : "rgba(255,255,255,0.08)",
                }}
              >
                {isOn ? <Ionicons name="checkmark" size={15} color="#0D0F14" /> : null}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      <View className="border-t border-dark-border px-6 pb-3 pt-3">
        <PrimaryButton
          label={selectedKeys.length ? `Save (${selectedKeys.length} selected)` : "Save"}
          onPress={save}
          disabled={!isDirty}
          loading={saving}
        />
      </View>
    </Screen>
  );
}
