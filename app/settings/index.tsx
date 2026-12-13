import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, Share, Switch, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import * as FileSystem from "expo-file-system/legacy";
import * as ImagePicker from "expo-image-picker";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { useRouter, type Href } from "expo-router";
import * as Sharing from "expo-sharing";

import { PageHeading } from "../../components/PageHeading";
import { ActionSheet } from "../../components/ActionSheet";
import { AvatarCropModal } from "../../components/AvatarCropModal";
import { ContactsSyncCard } from "../../components/ContactsSyncCard";
import { LinkPressable } from "../../components/LinkPressable";
import { GlassSurface } from "../../components/NativeGlass";
import { PrimaryButton } from "../../components/PrimaryButton";
import { Screen } from "../../components/Screen";
import { TextField } from "../../components/TextField";
import { ACCENT_THEMES, type AccentTheme } from "../../lib/appearance";
import { setAccentKey, useAccent } from "../../lib/appearanceStore";
import {
  APP_ICONS_SUPPORTED,
  APP_ICON_VARIANTS,
  DEFAULT_APP_ICON_PREVIEW,
  getCurrentAppIcon,
  setAppIcon,
} from "../../lib/appIcon";
import { api } from "../../lib/plotlist/api";
import { getUserFacingApiErrorMessage } from "../../lib/api/client";
import { clearAuthTokens, getStoredSignInPhone } from "../../lib/authStorage";
import { uploadAvatarImage } from "../../lib/avatarUpload";
import { getContactSyncAlertCopy } from "../../lib/contactSync";
import { loadDeviceContacts } from "../../lib/deviceContacts";
import { confirmAction, notify, notifyError } from "../../lib/dialogs";
import { useAuthActions } from "../../lib/plotlist/auth";
import { callQuery } from "../../lib/plotlist/rpc";
import { useAction, useMutation, useQuery } from "../../lib/plotlist/react";
import { setContactsSyncDismissed } from "../../lib/preferences";
import { reconcileNotificationOverrides } from "../../lib/notificationPrefOverrides";
import { queryClient } from "../../lib/queryClient";
import { resolveStorageUrl } from "../../lib/storageUrl";
import {
  PURCHASES_SUPPORTED,
  presentProPaywall,
  restoreProPurchases,
  showManageSubscriptions,
} from "../../lib/purchases";
import { useProStatus } from "../../lib/useProStatus";
import { showFeedbackForm } from "../../lib/sentry";
import { sanitizeUsername, validateUsername } from "../../lib/username";

function formatPhone(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  const local = digits.startsWith("1") && digits.length === 11 ? digits.slice(1) : digits;
  if (local.length === 10) {
    return `(${local.slice(0, 3)}) ${local.slice(3, 6)}-${local.slice(6)}`;
  }
  return raw;
}

function SettingsRow({
  icon,
  iconColor = "#9BA1B0",
  label,
  onPress,
  href,
  destructive = false,
  loading = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  iconColor?: string;
  label: string;
  onPress?: () => void;
  href?: Href;
  destructive?: boolean;
  loading?: boolean;
}) {
  const rowClassName =
    "flex-row items-center gap-3 rounded-2xl px-4 py-3.5 active:bg-dark-hover hover:bg-dark-hover web:transition-colors";
  const content = (
    <>
      <Ionicons
        name={icon}
        size={20}
        color={destructive ? "#EF4444" : iconColor}
      />
      <Text
        className={`flex-1 text-base ${
          destructive
            ? "font-medium text-status-danger"
            : "font-medium text-text-primary"
        }`}
      >
        {label}
      </Text>
      {loading ? (
        <ActivityIndicator size="small" color="#8993A6" />
      ) : (
        <Ionicons name="chevron-forward" size={16} color="#8993A6" />
      )}
    </>
  );
  // Navigation rows render a real link on web (cmd/middle-click work);
  // action rows stay plain Pressables.
  if (href) {
    return (
      <LinkPressable
        href={href}
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          onPress?.();
        }}
        disabled={loading}
        className={rowClassName}
      >
        {content}
      </LinkPressable>
    );
  }
  return (
    <Pressable
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress?.();
      }}
      disabled={loading}
      className={rowClassName}
    >
      {content}
    </Pressable>
  );
}

function NotificationToggleRow({
  label,
  description,
  value,
  onChange,
  isLast = false,
}: {
  label: string;
  description: string;
  value: boolean;
  onChange: (value: boolean) => void;
  isLast?: boolean;
}) {
  const accent = useAccent();
  return (
    <View
      className={`flex-row items-center gap-3 px-4 py-3.5 ${
        isLast ? "" : "border-b border-dark-border"
      }`}
    >
      <View className="flex-1">
        <Text className="text-base font-medium text-text-primary">{label}</Text>
        <Text className="mt-0.5 text-[13px] leading-[18px] text-text-secondary">{description}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={(next) => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          onChange(next);
        }}
        trackColor={{ true: accent.ramp[500], false: "#2A2F3A" }}
        thumbColor="#F1F3F7"
      />
    </View>
  );
}

function AccentThemeRow({
  isPro,
  ensurePro,
}: {
  isPro: boolean;
  ensurePro: () => Promise<boolean>;
}) {
  const accent = useAccent();

  const handleSelect = (theme: AccentTheme) => {
    void (async () => {
      if (theme.key === accent.key) return;
      if (theme.pro && !isPro && !(await ensurePro())) return;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setAccentKey(theme.key);
    })();
  };

  return (
    <View className="flex-row items-start justify-between px-4 py-3.5">
      {ACCENT_THEMES.map((theme) => {
        const selected = theme.key === accent.key;
        const locked = theme.pro && !isPro;
        return (
          <Pressable
            key={theme.key}
            onPress={() => handleSelect(theme)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={`${theme.label} accent${locked ? " · Plotlist Pro" : ""}`}
            className="items-center gap-1.5 active:opacity-70"
          >
            <View
              className="items-center justify-center rounded-full border-2"
              style={{
                width: 42,
                height: 42,
                borderColor: selected ? "#F1F3F7" : "transparent",
              }}
            >
              <View
                className="rounded-full"
                style={{ width: 30, height: 30, backgroundColor: theme.ramp[400] }}
              />
              {locked ? (
                <View className="absolute bottom-0 right-0 rounded-full bg-black/70 p-1">
                  <Ionicons name="lock-closed" size={8} color="#FACC15" />
                </View>
              ) : null}
            </View>
            <Text
              className={`text-[11px] ${
                selected ? "font-semibold text-text-primary" : "text-text-tertiary"
              }`}
            >
              {theme.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function AppIconRow({
  isPro,
  ensurePro,
}: {
  isPro: boolean;
  ensurePro: () => Promise<boolean>;
}) {
  // The choice lives in iOS itself — no preference storage.
  const [currentIcon, setCurrentIcon] = useState<string | null>(() => getCurrentAppIcon());
  const [switching, setSwitching] = useState(false);

  const options: Array<{ key: string | null; label: string; preview: number }> = [
    { key: null, label: "Midnight", preview: DEFAULT_APP_ICON_PREVIEW },
    ...APP_ICON_VARIANTS,
  ];

  const handleSelect = (key: string | null) => {
    void (async () => {
      if (switching || key === currentIcon) return;
      if (key !== null && !isPro && !(await ensurePro())) return;
      setSwitching(true);
      try {
        // iOS shows its own confirmation alert here — expected.
        if (await setAppIcon(key)) {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          setCurrentIcon(key);
        } else {
          notifyError("Could not change icon", "Try again in a moment.");
        }
      } finally {
        setSwitching(false);
      }
    })();
  };

  return (
    <View className="flex-row items-start justify-between px-4 py-3.5">
      {options.map((option) => {
        const selected = option.key === currentIcon;
        const locked = option.key !== null && !isPro;
        return (
          <Pressable
            key={option.key ?? "default"}
            onPress={() => handleSelect(option.key)}
            disabled={switching}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={`${option.label} app icon${locked ? " · Plotlist Pro" : ""}`}
            className="items-center gap-1.5 active:opacity-70"
          >
            <View
              className="overflow-hidden rounded-xl border-2"
              style={{ borderColor: selected ? "#F1F3F7" : "transparent" }}
            >
              <Image
                source={option.preview}
                style={{ width: 46, height: 46, borderRadius: 10 }}
                contentFit="cover"
              />
              {locked ? (
                <View className="absolute bottom-0.5 right-0.5 rounded-full bg-black/70 p-1">
                  <Ionicons name="lock-closed" size={8} color="#FACC15" />
                </View>
              ) : null}
            </View>
            <Text
              className={`text-[11px] ${
                selected ? "font-semibold text-text-primary" : "text-text-tertiary"
              }`}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function SectionHeader({ title }: { title: string }) {
  return (
    <Text className="mb-2 text-xs font-bold uppercase tracking-widest text-text-tertiary">
      {title}
    </Text>
  );
}

async function downloadExportOnWeb(filename: string, payload: string) {
  const blob = new Blob([payload], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = globalThis.document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function SettingsScreen() {
  const { signOut } = useAuthActions();
  const router = useRouter();
  const me = useQuery(api.users.me);
  const hasProfile = Boolean(me?._id);
  const updateProfile = useMutation(api.users.updateProfile);
  const generateUploadUrl = useMutation(api.storage.generateUploadUrl);
  const deleteAccount = useMutation(api.users.deleteAccount);
  const clearSync = useMutation(api.contacts.clearSync);
  const syncContacts = useAction(api.contacts.syncSnapshot);
  const contactStatus = useQuery(api.contacts.getStatus, hasProfile ? {} : "skip");
  const notificationPrefs = useQuery(
    api.notifications.getPreferences,
    hasProfile ? {} : "skip",
  ) as Record<string, boolean> | undefined;
  const updateNotificationPrefs = useMutation(api.notifications.updatePreferences);
  const [notificationOverrides, setNotificationOverrides] = useState<Record<string, boolean>>({});
  // An override only needs to live until the server agrees with it; a
  // session-long override would shadow changes made elsewhere.
  useEffect(() => {
    if (!notificationPrefs) return;
    setNotificationOverrides((current) =>
      reconcileNotificationOverrides(current, notificationPrefs),
    );
  }, [notificationPrefs]);
  const resolvedNotificationPrefs = {
    episodes: true,
    follows: true,
    likes: true,
    comments: true,
    streaming: true,
    premieres: true,
    recaps: true,
    ...(notificationPrefs ?? {}),
    ...notificationOverrides,
  };
  const toggleNotificationPref = (key: string) => (value: boolean) => {
    setNotificationOverrides((current) => ({ ...current, [key]: value }));
    void updateNotificationPrefs({ preferences: { [key]: value } })
      .then((saved) => {
        // The mutation echoes the merged preferences; seed the cache so the
        // reconcile effect drops the override without flashing the old value
        // while the post-mutation refetch is still in flight.
        if (saved && typeof saved === "object" && hasProfile) {
          queryClient.setQueryData(
            ["plotlist-rpc", "query", "notifications:getPreferences", {}],
            saved,
          );
        }
      })
      .catch(() => {
        setNotificationOverrides((current) => ({ ...current, [key]: !value }));
      });
  };
  const avatarUrl = resolveStorageUrl(me?.avatarStorageId);

  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [username, setUsername] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [syncingContacts, setSyncingContacts] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [cropImage, setCropImage] = useState<{
    uri: string;
    width: number;
    height: number;
  } | null>(null);
  const [signInPhoneLabel, setSignInPhoneLabel] = useState<string | null>(null);
  const proStatus = useProStatus();
  const accent = useAccent();
  const [proPaywallBusy, setProPaywallBusy] = useState(false);
  const [restoringPurchases, setRestoringPurchases] = useState(false);

  const handleUpgradeToPro = async () => {
    if (proPaywallBusy) return;
    setProPaywallBusy(true);
    try {
      const outcome = await presentProPaywall();
      if (outcome === "purchased" || outcome === "restored") {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } else if (outcome === "error") {
        notifyError(
          "Purchase failed",
          "Something went wrong talking to the store. You weren't charged — try again in a moment.",
        );
      } else if (outcome === "unavailable") {
        notifyError("Not available", "Purchases aren't available in this build.");
      }
    } finally {
      setProPaywallBusy(false);
    }
  };

  const handleRestorePurchases = async () => {
    if (restoringPurchases) return;
    setRestoringPurchases(true);
    try {
      const restored = await restoreProPurchases();
      if (restored.isPro) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } else {
        notifyError(
          "Nothing to restore",
          "No previous Plotlist Pro purchase was found for this store account.",
        );
      }
    } catch (error) {
      notifyError(
        "Restore failed",
        String((error as Error)?.message ?? error),
      );
    } finally {
      setRestoringPurchases(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void getStoredSignInPhone().then((phone) => {
      if (!cancelled) {
        setSignInPhoneLabel(formatPhone(phone));
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (me && displayName === "") {
      setDisplayName(me.displayName ?? me.name ?? "");
    }
    if (me && bio === "") {
      setBio(me.bio ?? "");
    }
    if (me && username === "") {
      setUsername(me.username ?? "");
    }
  }, [bio, displayName, me, username]);

  const handleUsernameChange = useCallback((raw: string) => {
    setUsername(sanitizeUsername(raw));
  }, []);

  const usernameError = useMemo(() => validateUsername(username), [username]);

  const isDirty = useMemo(() => {
    if (!me) return false;
    const origName = me.displayName ?? me.name ?? "";
    const origBio = me.bio ?? "";
    const origUsername = me.username ?? "";
    return displayName !== origName || bio !== origBio || username !== origUsername;
  }, [me, displayName, bio, username]);

  const canSave = isDirty && !usernameError && !saving;

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      await updateProfile({
        displayName: displayName || undefined,
        bio: bio || undefined,
        username: username || undefined,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      const msg = String(error);
      if (msg.toLowerCase().includes("username already taken")) {
        notifyError("Username taken", "That username is already in use. Try another one.");
      } else {
        notifyError("Could not save", getUserFacingApiErrorMessage(error) ?? msg);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const data = await callQuery(api.users.exportData, {});
      const payload = JSON.stringify(data, null, 2);
      const who = me?.username ? `${me.username}-` : "";
      const filename = `plotlist-${who}${new Date().toISOString().slice(0, 10)}.json`;

      if (Platform.OS === "web") {
        await downloadExportOnWeb(filename, payload);
        return;
      }

      const directory = FileSystem.cacheDirectory ?? FileSystem.documentDirectory;
      if (!directory) {
        throw new Error("File system unavailable");
      }

      const fileUri = `${directory}${filename}`;
      await FileSystem.writeAsStringAsync(fileUri, payload, {
        encoding: FileSystem.EncodingType.UTF8,
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri, {
          dialogTitle: "Export Plotlist data",
          mimeType: "application/json",
          UTI: "public.json",
        });
        return;
      }

      await Share.share({
        title: "Plotlist export",
        url: fileUri,
        message: "Plotlist export",
      });
    } catch (error) {
      notifyError("Export failed", String(error));
    } finally {
      setExporting(false);
    }
  };

  const handleSignOut = () => {
    void signOut()
      .catch(() => {})
      .finally(async () => {
        await clearAuthTokens();
        router.replace("/sign-in");
      });
  };

  const handleDelete = async () => {
    confirmAction({
      title: "Delete account",
      message:
        "This will permanently delete your account and all data. This action cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
      onConfirm: async () => {
        try {
          await deleteAccount({});
          await signOut();
          await clearAuthTokens();
          router.replace("/sign-in");
        } catch (error) {
          notifyError("Delete failed", String(error));
        }
      },
    });
  };

  const handlePickAvatar = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
        quality: 1,
      });
      if (result.canceled) return;

      const asset = result.assets[0];
      setCropImage({
        uri: asset.uri,
        width: asset.width,
        height: asset.height,
      });
    } catch (error) {
      notifyError("Could not open photo library", String(error));
    }
  };

  const handleCroppedAvatar = async (croppedUri: string) => {
    setCropImage(null);
    try {
      setUploading(true);
      const storageId = await uploadAvatarImage({
        uri: croppedUri,
        mimeType: "image/jpeg",
        generateUploadUrl: () => generateUploadUrl({}),
      });
      await updateProfile({ avatarStorageId: storageId });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      notifyError("Upload failed", String(error));
    } finally {
      setUploading(false);
    }
  };

  const isPro = proStatus.isPro || me?.isPro === true;
  const backdropUrl: string | null = me?.profileBackdropUrl ?? null;
  const [backdropBusy, setBackdropBusy] = useState(false);
  const [digestSheetVisible, setDigestSheetVisible] = useState(false);
  const [digestHourOverride, setDigestHourOverride] = useState<number | null>(null);
  const [calendarBusy, setCalendarBusy] = useState(false);
  const mutedShows = useQuery(
    api.notifications.getMutedShows,
    hasProfile ? {} : "skip",
  ) as any[] | undefined;

  // Contextual paywall gate shared by every Pro control below: free users
  // get the paywall in place, and a successful purchase continues the tap.
  const ensurePro = async () => {
    if (isPro) return true;
    const outcome = await presentProPaywall();
    return outcome === "purchased" || outcome === "restored";
  };

  const toggleProNotificationPref = (key: string) => (value: boolean) => {
    void (async () => {
      if (!(await ensurePro())) return;
      toggleNotificationPref(key)(value);
    })();
  };

  const resolvedDigestHour =
    digestHourOverride ??
    (typeof (notificationPrefs as any)?.digestHour === "number"
      ? ((notificationPrefs as any).digestHour as number)
      : 17);
  const formatDigestHour = (hour: number) =>
    new Date(2000, 0, 1, hour).toLocaleTimeString(undefined, { hour: "numeric" });

  const handlePickDigestHour = () => {
    void (async () => {
      if (!(await ensurePro())) return;
      setDigestSheetVisible(true);
    })();
  };

  const saveDigestHour = (hour: number) => {
    setDigestSheetVisible(false);
    const previous = resolvedDigestHour;
    setDigestHourOverride(hour);
    void updateNotificationPrefs({ preferences: {}, digestHour: hour }).catch(() => {
      setDigestHourOverride(previous);
      notifyError("Could not save", "Your alert time didn't stick. Try again.");
    });
  };

  const handleCalendarFeed = () => {
    void (async () => {
      if (calendarBusy) return;
      if (!(await ensurePro())) return;
      setCalendarBusy(true);
      try {
        const feed = (await callQuery(api.releaseCalendar.getIcalFeedUrl, {})) as {
          url: string;
          webcalUrl: string;
        };
        if (Platform.OS === "web") {
          await navigator.clipboard.writeText(feed.url);
          notify(
            "Feed link copied",
            "Paste it into Apple or Google Calendar under “Add calendar subscription”.",
          );
        } else {
          // webcal:// makes iOS offer "Subscribe" directly.
          await Share.share({ url: feed.webcalUrl, message: feed.webcalUrl });
        }
      } catch (error) {
        notifyError("Could not get feed", String((error as Error)?.message ?? error));
      } finally {
        setCalendarBusy(false);
      }
    })();
  };

  // Paywall placement follows the launch strategy: the locked control itself
  // is the contextual upsell — tapping it while free opens the paywall, and a
  // successful purchase continues straight into the picker.
  const handleChangeBackdrop = async () => {
    if (backdropBusy) return;
    if (!isPro) {
      const outcome = await presentProPaywall();
      if (outcome === "unavailable") {
        notifyError(
          "Get Plotlist Pro on the app",
          "Subscriptions are available in the iOS app for now — your Pro perks work everywhere once subscribed.",
        );
        return;
      }
      if (outcome !== "purchased" && outcome !== "restored") return;
    }
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
        quality: 0.9,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      setBackdropBusy(true);
      const storageId = await uploadAvatarImage({
        uri: asset.uri,
        mimeType: asset.mimeType ?? "image/jpeg",
        generateUploadUrl: () => generateUploadUrl({}),
      });
      await updateProfile({ profileBackdropStorageId: storageId });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      // The server gate reads the webhook-maintained entitlement, which can
      // trail an in-app purchase by a few seconds.
      const message = String(error);
      if (message.includes("pro_required")) {
        notifyError(
          "Almost there",
          "Your Plotlist Pro purchase is still processing. Try again in a few seconds.",
        );
      } else {
        notifyError("Upload failed", message);
      }
    } finally {
      setBackdropBusy(false);
    }
  };

  const handleRemoveBackdrop = () => {
    confirmAction({
      title: "Remove backdrop",
      message: "Your profile goes back to the standard Plotlist header.",
      confirmLabel: "Remove",
      destructive: true,
      onConfirm: async () => {
        try {
          await updateProfile({ profileBackdropStorageId: null });
        } catch (error) {
          notifyError("Could not remove backdrop", String(error));
        }
      },
    });
  };

  const handleSyncContacts = async () => {
    try {
      setSyncingContacts(true);
      const entries = await loadDeviceContacts();
      const result = await syncContacts({ entries });
      await setContactsSyncDismissed(false);
      const copy = getContactSyncAlertCopy(result);
      Alert.alert(copy.title, copy.message);
    } catch (error) {
      notifyError("Sync failed", String(error));
    } finally {
      setSyncingContacts(false);
    }
  };

  const handleClearContacts = async () => {
    confirmAction({
      title: "Clear synced contacts",
      message:
        "This removes your contact match snapshot from Plotlist. You can sync again anytime.",
      confirmLabel: "Clear",
      destructive: true,
      onConfirm: async () => {
        try {
          await clearSync({});
          await setContactsSyncDismissed(false);
        } catch (error) {
          notifyError("Could not clear contacts", String(error));
        }
      },
    });
  };

  return (
    <Screen scroll>
      <View className="px-6 pt-6 pb-8">
        <AvatarCropModal
          visible={cropImage !== null}
          imageUri={cropImage?.uri ?? null}
          imageWidth={cropImage?.width ?? 0}
          imageHeight={cropImage?.height ?? 0}
          onCrop={handleCroppedAvatar}
          onCancel={() => setCropImage(null)}
        />

        <View className="mb-5">
          <PageHeading>Settings</PageHeading>
        </View>
        {/* ── Profile header ── */}
        <View className="items-center gap-1.5">
          <Pressable
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              handlePickAvatar();
            }}
            disabled={uploading}
            accessibilityRole="button"
            accessibilityLabel="Change profile photo"
            className="relative"
          >
            {avatarUrl ? (
              <Image
                source={{ uri: avatarUrl }}
                style={{ width: 96, height: 96, borderRadius: 48 }}
                contentFit="cover"
              />
            ) : (
              <View
                className="items-center justify-center rounded-full bg-dark-elevated"
                style={{ width: 96, height: 96 }}
              >
                <Text className="text-2xl font-semibold text-text-secondary">
                  {(me?.displayName ?? me?.name ?? "?")[0]?.toUpperCase()}
                </Text>
              </View>
            )}
            <View
              className="absolute items-center justify-center rounded-full border-2 border-dark-bg bg-brand-500"
              style={{ width: 30, height: 30, bottom: 0, right: 0 }}
            >
              {uploading ? (
                <ActivityIndicator size={12} color="#fff" />
              ) : (
                <Ionicons name="camera" size={15} color="#fff" />
              )}
            </View>
          </Pressable>
          <Text className="text-[13px] leading-[18px] text-text-secondary">
            {uploading
              ? "Uploading..."
              : Platform.OS === "web"
                ? "Click to change photo"
                : "Tap to change photo"}
          </Text>
        </View>

        {/* ── Pro backdrop ── */}
        <View className="mt-5">
          <Pressable
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              void handleChangeBackdrop();
            }}
            disabled={backdropBusy}
            accessibilityRole="button"
            accessibilityLabel={
              backdropUrl ? "Change profile backdrop" : "Add a profile backdrop"
            }
            className="active:opacity-80"
          >
            <View
              className="overflow-hidden rounded-2xl border border-white/10"
              style={{ height: 96 }}
            >
              {backdropUrl ? (
                <Image
                  source={{ uri: backdropUrl }}
                  style={{ flex: 1 }}
                  contentFit="cover"
                  transition={150}
                />
              ) : (
                <View className="flex-1 items-center justify-center bg-dark-elevated">
                  <Ionicons name="image-outline" size={20} color="#8993A6" />
                  <Text className="mt-1 text-[13px] leading-[18px] text-text-secondary">
                    Add a profile backdrop
                  </Text>
                </View>
              )}
              <View className="absolute right-2 top-2 flex-row items-center gap-1 rounded-full bg-black/55 px-2 py-1">
                {backdropBusy ? (
                  <ActivityIndicator size={10} color="#FACC15" />
                ) : (
                  <Ionicons
                    name={isPro ? "sparkles" : "lock-closed"}
                    size={10}
                    color="#FACC15"
                  />
                )}
                <Text className="text-[10px] font-bold text-text-primary">PRO</Text>
              </View>
            </View>
          </Pressable>
          {backdropUrl ? (
            <Pressable
              onPress={handleRemoveBackdrop}
              accessibilityRole="button"
              accessibilityLabel="Remove profile backdrop"
              className="mt-1.5 self-start active:opacity-70"
            >
              <Text className="text-xs font-medium text-status-danger">
                Remove backdrop
              </Text>
            </Pressable>
          ) : (
            <Text className="mt-1.5 text-xs leading-4 text-text-tertiary">
              Shown across the top of your public profile.
              {isPro ? "" : " A Plotlist Pro perk."}
            </Text>
          )}
        </View>

        {/* ── Profile fields ── */}
        <View className="mt-8">
          <SectionHeader title="Profile" />
          <View className="mt-1 gap-5">
            <TextField
              label="Display name"
              value={displayName}
              onChangeText={setDisplayName}
              placeholder={me?.displayName ?? "Your name"}
              autoCapitalize="words"
              maxLength={40}
            />
            <TextField
              label="Username"
              value={username}
              onChangeText={handleUsernameChange}
              placeholder={me?.username ?? "username"}
              autoCapitalize="none"
              autoComplete="username"
              prefix="@"
              maxLength={20}
              error={username.length > 0 ? usernameError : undefined}
              hint={
                !usernameError && username.length > 0
                  ? "Letters, numbers, and underscores only"
                  : undefined
              }
            />
            <TextField
              label="Bio"
              value={bio}
              onChangeText={setBio}
              placeholder="Tell people about yourself..."
              autoCapitalize="sentences"
              multiline
              maxLength={160}
              hint={bio.length > 0 ? `${bio.length}/160` : undefined}
            />
          </View>

          {/* Save */}
          <PrimaryButton
            label={saving ? "Saving..." : isDirty ? "Save changes" : "No changes"}
            onPress={handleSave}
            disabled={!canSave}
            loading={saving}
            className="mt-6"
          />
        </View>

        <View className="mt-10">
          <SectionHeader title="Privacy" />
          <GlassSurface radius={16} variant="surface" style={{ marginTop: 8 }}>
            <SettingsRow
              icon={me?.isPrivate ? "lock-closed-outline" : "shield-outline"}
              iconColor={accent.ramp[400]}
              label="Privacy & blocked accounts"
              href="/settings/privacy"
            />
          </GlassSurface>
          <Text className="mt-2 text-xs leading-4 text-text-tertiary">
            {me?.isPrivate
              ? "Your account is private — new followers need your approval."
              : "Private account, per-section profile visibility, and blocked accounts."}
          </Text>
        </View>

        {/* ── Streaming ── */}
        <View className="mt-10">
          <SectionHeader title="Streaming" />
          <GlassSurface radius={16} variant="surface" style={{ marginTop: 8 }}>
            <SettingsRow
              icon="tv-outline"
              iconColor={accent.ramp[400]}
              label="My streaming services"
              href="/settings/streaming"
            />
          </GlassSurface>
          <Text className="mt-2 text-xs leading-4 text-text-tertiary">
            Home and search filter streaming rooms and lean picks toward services you have.
          </Text>
        </View>

        {/* ── Plotlist Pro ── */}
        {/* Purchases are native-only; web billing ships separately, so the
            section stays hidden on web (also keeps App Store review happy). */}
        {PURCHASES_SUPPORTED ? (
          <View className="mt-10">
            <SectionHeader title="Plotlist Pro" />
            <GlassSurface radius={16} variant="surface" style={{ marginTop: 8 }}>
              {isPro ? (
                <SettingsRow
                  icon="sparkles"
                  iconColor="#FACC15"
                  label="Manage your subscription"
                  onPress={() => void showManageSubscriptions()}
                />
              ) : (
                <SettingsRow
                  icon="sparkles"
                  iconColor="#FACC15"
                  label="Upgrade to Plotlist Pro"
                  onPress={() => void handleUpgradeToPro()}
                  loading={proPaywallBusy}
                />
              )}
              <SettingsRow
                icon="calendar-outline"
                iconColor={accent.ramp[400]}
                label="Calendar feed for your shows"
                onPress={handleCalendarFeed}
                loading={calendarBusy}
              />
              {Platform.OS !== "web" ? (
                <SettingsRow
                  icon="refresh-outline"
                  label="Restore purchases"
                  onPress={() => void handleRestorePurchases()}
                  loading={restoringPurchases}
                />
              ) : null}
            </GlassSurface>
            <Text className="mt-2 text-xs leading-4 text-text-tertiary">
              {isPro
                ? proStatus.expirationDate
                  ? `Subscribed — ${proStatus.willRenew ? "renews" : "active until"} ${new Date(
                      proStatus.expirationDate,
                    ).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}.`
                  : "Subscribed — thanks for supporting Plotlist."
                : "Unlimited vibe search, all-time stats, themes, and more."}
            </Text>
          </View>
        ) : null}

        {/* ── Appearance ── */}
        <View className="mt-10">
          <SectionHeader title="Appearance" />
          <GlassSurface radius={16} variant="surface" style={{ marginTop: 8 }}>
            <AccentThemeRow isPro={isPro} ensurePro={ensurePro} />
          </GlassSurface>
          {APP_ICONS_SUPPORTED ? (
            <GlassSurface radius={16} variant="surface" style={{ marginTop: 8 }}>
              <AppIconRow isPro={isPro} ensurePro={ensurePro} />
            </GlassSurface>
          ) : null}
          <Text className="mt-2 text-xs leading-4 text-text-tertiary">
            {APP_ICONS_SUPPORTED
              ? "Accent recolors buttons, links, and highlights; the icon swaps on your Home Screen."
              : "Recolors buttons, links, and highlights across Plotlist."}
            {isPro ? "" : " Beyond the defaults, a Plotlist Pro perk."}
          </Text>
        </View>

        {/* ── Notifications ── */}
        <View className="mt-10">
          <SectionHeader title="Notifications" />
          <GlassSurface radius={16} variant="surface" style={{ marginTop: 8 }}>
            <NotificationToggleRow
              label="New episodes"
              description="A heads-up the evening a show you're watching drops an episode."
              value={resolvedNotificationPrefs.episodes}
              onChange={toggleNotificationPref("episodes")}
            />
            <NotificationToggleRow
              label="New followers"
              description="When someone starts following you."
              value={resolvedNotificationPrefs.follows}
              onChange={toggleNotificationPref("follows")}
            />
            <NotificationToggleRow
              label="Likes"
              description="When someone likes your review, log, or list."
              value={resolvedNotificationPrefs.likes}
              onChange={toggleNotificationPref("likes")}
            />
            <NotificationToggleRow
              label="Comments"
              description="When someone comments on your review, log, or list."
              value={resolvedNotificationPrefs.comments}
              onChange={toggleNotificationPref("comments")}
            />
            <NotificationToggleRow
              label="Streaming arrivals · Pro"
              description="When a watchlist show lands on one of your streaming services."
              value={resolvedNotificationPrefs.streaming}
              onChange={toggleProNotificationPref("streaming")}
            />
            <NotificationToggleRow
              label="Premieres & returns · Pro"
              description="When a show on your watchlist premieres or comes back for a new season."
              value={resolvedNotificationPrefs.premieres}
              onChange={toggleProNotificationPref("premieres")}
            />
            <NotificationToggleRow
              label="Monthly recap · Pro"
              description="A mini-wrapped of your month in TV on the 1st."
              value={resolvedNotificationPrefs.recaps}
              onChange={toggleProNotificationPref("recaps")}
              isLast
            />
          </GlassSurface>
          <GlassSurface radius={16} variant="surface" style={{ marginTop: 8 }}>
            <Pressable
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                handlePickDigestHour();
              }}
              accessibilityRole="button"
              accessibilityLabel="Change episode alert time"
              className="flex-row items-center gap-3 rounded-2xl px-4 py-3.5 active:bg-dark-hover hover:bg-dark-hover web:transition-colors"
            >
              <Ionicons name="time-outline" size={20} color="#FACC15" />
              <View className="flex-1">
                <Text className="text-base font-medium text-text-primary">
                  Alert time · Pro
                </Text>
                <Text className="mt-0.5 text-[13px] leading-[18px] text-text-secondary">
                  When "new episode tonight" alerts arrive.
                </Text>
              </View>
              <Text className="text-sm font-semibold text-brand-400">
                {formatDigestHour(resolvedDigestHour)}
              </Text>
            </Pressable>
            <SettingsRow
              icon="notifications-off-outline"
              label={
                mutedShows && mutedShows.length > 0
                  ? `Muted shows (${mutedShows.length})`
                  : "Muted shows"
              }
              href={"/settings/muted" as Href}
            />
          </GlassSurface>
          <Text className="mt-2 text-xs leading-4 text-text-tertiary">
            Applies to push notifications on this account. Everything still appears in your
            in-app inbox.
          </Text>
        </View>

        <ActionSheet
          visible={digestSheetVisible}
          onClose={() => setDigestSheetVisible(false)}
          title="Episode alert time"
          options={[8, 10, 12, 15, 17, 19, 20, 21, 22].map((hour) => ({
            label:
              hour === 17
                ? `${formatDigestHour(hour)} (default)`
                : formatDigestHour(hour),
            onPress: () => saveDigestHour(hour),
          }))}
        />

        {/* ── Contacts ── */}
        {/* Address-book sync is native-only; on web the section only appears
            while the verify-phone row is relevant. */}
        {Platform.OS !== "web" || (me && me.hasVerifiedPhone === false) ? (
        <View className="mt-10">
          <SectionHeader title="Contacts" />
          {me && me.hasVerifiedPhone === false ? (
            <>
              <GlassSurface radius={16} variant="surface" style={{ marginTop: 8 }}>
                <SettingsRow
                  icon="call-outline"
                  iconColor={accent.ramp[400]}
                  label="Verify your number to be found by friends"
                  href="/settings/verify-phone"
                />
              </GlassSurface>
              <Text className="mb-1 mt-2 text-xs leading-4 text-text-tertiary">
                One-time verification so friends who have your number can find you.
                We only keep a scrambled hash and never text you afterward.
              </Text>
            </>
          ) : null}
          <View className="mt-2">
            <ContactsSyncCard
              title={contactStatus?.hasSynced ? "Contacts are connected" : "Connect your contacts"}
              description="Resync your address book to refresh matches and invite candidates. Raw phone numbers are never stored."
              buttonLabel={contactStatus?.hasSynced ? "Resync contacts" : "Sync contacts"}
              onPress={handleSyncContacts}
              loading={syncingContacts}
              secondaryLabel={contactStatus?.hasSynced ? "Clear synced contacts" : undefined}
              onSecondaryPress={contactStatus?.hasSynced ? handleClearContacts : undefined}
              meta={
                contactStatus?.hasSynced
                  ? `${contactStatus.matchedCount} matches · ${contactStatus.invitedCount} invites sent`
                  : null
              }
            />
          </View>
        </View>
        ) : null}

        {/* ── Help ── */}
        <View className="mt-10">
          <SectionHeader title="Help" />
          <GlassSurface radius={16} variant="surface" style={{ marginTop: 8 }}>
            <SettingsRow
              icon="sparkles-outline"
              iconColor={accent.ramp[500]}
              label="Replay the welcome tour"
              href="/onboarding/welcome"
            />
            <SettingsRow
              icon="chatbubble-ellipses-outline"
              iconColor={accent.ramp[500]}
              label="Share feedback"
              onPress={() => showFeedbackForm()}
            />
          </GlassSurface>
        </View>

        {/* ── Legal ── */}
        <View className="mt-10">
          <SectionHeader title="Legal" />
          <GlassSurface radius={16} variant="surface" style={{ marginTop: 8 }}>
            <SettingsRow
              icon="document-text-outline"
              label="Terms of Service"
              href="/legal/terms"
            />
            <View className="mx-4 h-px bg-dark-border" />
            <SettingsRow
              icon="lock-closed-outline"
              label="Privacy Policy"
              href="/legal/privacy"
            />
            <View className="mx-4 h-px bg-dark-border" />
            <SettingsRow
              icon="people-outline"
              label="Community Guidelines"
              href="/legal/guidelines"
            />
          </GlassSurface>
        </View>

        {/* ── Account ── */}
        <View className="mt-10">
          <SectionHeader title="Account" />
          <GlassSurface radius={16} variant="surface" style={{ marginTop: 8 }}>
            {me?.isAdmin ? (
              <>
                <SettingsRow
                  icon="shield-checkmark-outline"
                  iconColor={accent.ramp[500]}
                  label="Admin reports"
                  href="/admin/reports"
                />
                <View className="mx-4 h-px bg-dark-border" />
              </>
            ) : null}
            <SettingsRow
              icon="swap-vertical-outline"
              iconColor={accent.ramp[500]}
              label="Import from Trakt"
              href="/settings/import-trakt"
            />
            <View className="mx-4 h-px bg-dark-border" />
            <SettingsRow
              icon="download-outline"
              label="Export my data"
              onPress={handleExport}
              loading={exporting}
            />
            <View className="mx-4 h-px bg-dark-border" />
            <SettingsRow
              icon="log-out-outline"
              label="Sign out"
              onPress={handleSignOut}
            />
          </GlassSurface>
        </View>

        {/* ── Danger zone ── */}
        <View className="mt-10">
          <GlassSurface radius={16} variant="surface">
            <SettingsRow
              icon="trash-outline"
              label="Delete my account"
              onPress={handleDelete}
              destructive
            />
          </GlassSurface>
        </View>

        {/* Footer */}
        <Text className="mt-8 text-center text-[13px] leading-[18px] text-text-secondary">
          {signInPhoneLabel
            ? `Signed in as ${signInPhoneLabel}`
            : `Signed in as @${me?.username ?? "you"}`}
        </Text>
      </View>
    </Screen>
  );
}
