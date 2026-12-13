import { ShimmerBlock } from "../../components/ShowDetailSkeleton";
import { SheetFrame } from "../../components/SheetFrame";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Alert,
  Keyboard,
  LayoutAnimation,
  Pressable,
  Text,
  UIManager,
  Platform,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, type Href } from "expo-router";

import { ReadingHeader } from "../../components/ReadingHeader";
import { ActionSheet, type ActionSheetOption } from "../../components/ActionSheet";
import { FanPreviewCard } from "../../components/FanPreviewCard";
import { ListForm } from "../../components/ListForm";
import { EmptyState } from "../../components/EmptyState";
import { Screen } from "../../components/Screen";
import { api } from "../../lib/plotlist/api";
import { useAccent } from "../../lib/appearanceStore";
import { useAuth, useMutation, usePaginatedQuery, useQuery } from "../../lib/plotlist/react";
import { guardedPush } from "../../lib/navigation";
import { getUserFacingApiErrorMessage } from "../../lib/api/client";
import { confirmAction, notifyError } from "../../lib/dialogs";
import {
  useIsDesktopWeb,
  usePosterGridLayout,
  WEB_PAGE_MAX_WIDTH,
} from "../../lib/webLayout";

if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

// Match the genre explorer's card grid: two columns inside px-6 on phones,
// widening to more columns as the desktop web content column grows.
const LIST_CARD_HEIGHT = 200;

// Own public lists lean the live accent, private ones go quiet slate, followed
// lists get the people-green from the search scope actions.
const LIST_ACCENTS = {
  private: "#94A3B8",
  followed: "#34D399",
};

function formatListMeta(list: any) {
  const parts: string[] = [];
  const itemCount = typeof list.itemCount === "number" ? list.itemCount : null;
  if (itemCount !== null) {
    parts.push(`${itemCount} ${itemCount === 1 ? "show" : "shows"}`);
  }
  if (list.isPublic) {
    const followerCount = typeof list.followerCount === "number" ? list.followerCount : 0;
    if (followerCount > 0) {
      parts.push(`${followerCount} ${followerCount === 1 ? "follower" : "followers"}`);
    }
  } else {
    parts.push("Private");
  }
  return parts.join(" · ");
}

// Desktop web only: list card actions are long-press-only on touch, so mice
// get a hover-revealed ellipsis that opens the same action sheet. Native (and
// touch web) renders the card untouched.
function CardHoverActions({
  onOpenActions,
  children,
}: {
  onOpenActions: () => void;
  children: ReactNode;
}) {
  const isDesktopWeb = useIsDesktopWeb();
  const [hovered, setHovered] = useState(false);
  if (!isDesktopWeb) {
    return <>{children}</>;
  }
  const hoverProps = {
    onMouseEnter: () => setHovered(true),
    onMouseLeave: () => setHovered(false),
  } as Record<string, unknown>;
  return (
    <View {...hoverProps}>
      {children}
      {hovered ? (
        <Pressable
          onPress={onOpenActions}
          accessibilityRole="button"
          accessibilityLabel="List actions"
          {...({ title: "List actions" } as Record<string, unknown>)}
          className="absolute right-2 top-2 h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/70 hover:bg-dark-hover web:transition-colors"
        >
          <Ionicons name="ellipsis-horizontal" size={16} color="#F1F3F7" />
        </Pressable>
      ) : null}
    </View>
  );
}

export default function ListsScreen() {
  const accent = useAccent();
  const { create } = useLocalSearchParams<{ create?: string }>();
  const { isAuthenticated } = useAuth();
  const { itemWidth: listCardWidth } = usePosterGridLayout({
    horizontalPadding: 48,
    gap: 12,
    minColumns: 2,
    targetItemWidth: 280,
  });
  // Edit sheet: bottom sheet on phones and iPad, centered dialog on
  // desktop web.
  const me = useQuery(api.users.me);
  const meId = me?._id;
  const listArgs = isAuthenticated && meId ? { userId: meId } : "skip";
  const {
    results: lists,
    status,
    loadMore,
  } = usePaginatedQuery(api.lists.listForUser, listArgs, { initialNumItems: 20 });
  const {
    results: followedLists,
    status: followedStatus,
    loadMore: loadMoreFollowed,
  } = usePaginatedQuery(api.lists.listFollowedByUser, isAuthenticated ? {} : "skip", {
    initialNumItems: 20,
  });

  const createList = useMutation(api.lists.create).withOptimisticUpdate(
    (localStore, args) => {
      if (!meId) return;
      const now = Date.now();
      const optimisticDoc = {
        _id: `optimistic:list:${now}`,
        _creationTime: now,
        ownerId: meId,
        title: args.title,
        description: args.description ?? null,
        isPublic: args.isPublic ?? true,
        commentsEnabled: args.commentsEnabled ?? true,
        coverUrl: null,
        createdAt: now,
        updatedAt: now,
        itemCount: 0,
        followerCount: 0,
        viewerIsFollowing: false,
        isOwner: true,
        previewPosters: [],
      };
      localStore.setPaginatedQuery(api.lists.listForUser, { userId: meId }, (current) => {
        if (!current) return current;
        const page = current.page ?? current.results ?? [];
        return { ...current, page: [optimisticDoc, ...page], results: [optimisticDoc, ...page] };
      });
    },
  );
  const updateList = useMutation(api.lists.update).withOptimisticUpdate(
    (localStore, args) => {
      if (!meId) return;
      localStore.setPaginatedQuery(api.lists.listForUser, { userId: meId }, (current) => {
        if (!current) return current;
        const patch = (item: any) =>
          item._id === args.listId
            ? {
                ...item,
                ...(args.title !== undefined ? { title: args.title } : null),
                ...(args.description !== undefined ? { description: args.description } : null),
                ...(args.isPublic !== undefined ? { isPublic: args.isPublic } : null),
                ...(args.commentsEnabled !== undefined
                  ? { commentsEnabled: args.commentsEnabled }
                  : null),
                updatedAt: Date.now(),
              }
            : item;
        const page = (current.page ?? current.results ?? []).map(patch);
        return { ...current, page, results: page };
      });
    },
  );
  const deleteList = useMutation(api.lists.deleteList).withOptimisticUpdate(
    (localStore, args) => {
      if (!meId) return;
      localStore.setPaginatedQuery(api.lists.listForUser, { userId: meId }, (current) => {
        if (!current) return current;
        const page = (current.page ?? current.results ?? []).filter(
          (item: any) => item._id !== args.listId,
        );
        return { ...current, page, results: page };
      });
    },
  );
  const unfollowList = useMutation(api.lists.unfollow).withOptimisticUpdate(
    (localStore, args) => {
      localStore.setPaginatedQuery(api.lists.listFollowedByUser, {}, (current) => {
        if (!current) return current;
        const page = (current.page ?? current.results ?? []).filter(
          (item: any) => item._id !== args.listId,
        );
        return { ...current, page, results: page };
      });
    },
  );

  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [isPublic, setIsPublic] = useState(true);
  const [commentsEnabled, setCommentsEnabled] = useState(true);
  const [creating, setCreating] = useState(false);

  const [selectedList, setSelectedList] = useState<any | null>(null);
  const [actionsVisible, setActionsVisible] = useState(false);
  const [followedActionsList, setFollowedActionsList] = useState<any | null>(null);

  const [editingList, setEditingList] = useState<any | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editIsPublic, setEditIsPublic] = useState(true);
  const [editCommentsEnabled, setEditCommentsEnabled] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  useEffect(() => {
    if (create === "1") {
      setShowForm(true);
    }
  }, [create]);

  const toggleForm = () => {
    setShowForm((prev) => !prev);
    if (showForm) {
      setTitle("");
      setDescription("");
      Keyboard.dismiss();
    }
  };

  const handleCreate = useCallback(async () => {
    if (!isAuthenticated) {
      // Web sends signed-out users straight to sign-in; the native alert
      // stays exactly as it was.
      if (Platform.OS === "web") {
        guardedPush("/sign-in");
      } else {
        Alert.alert("Sign in required", "Create a list after signing in.");
      }
      return;
    }
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      notifyError("Missing title", "Give your list a name.");
      return;
    }
    setCreating(true);
    // Preserve the draft on a failed save, including the privacy controls.
    Keyboard.dismiss();
    try {
      await createList({
        title: trimmedTitle,
        description: description.trim() || undefined,
        isPublic,
        commentsEnabled,
      });
      setShowForm(false);
      setTitle("");
      setDescription("");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      notifyError("Could not create list", getUserFacingApiErrorMessage(error) ?? String(error));
    } finally {
      setCreating(false);
    }
  }, [commentsEnabled, createList, description, isAuthenticated, isPublic, title]);

  const openEdit = useCallback((list: any) => {
    setEditingList(list);
    setEditTitle(list.title ?? "");
    setEditDescription(list.description ?? "");
    setEditIsPublic(Boolean(list.isPublic));
    setEditCommentsEnabled(list.commentsEnabled !== false);
  }, []);

  const handleSaveEdit = useCallback(async () => {
    if (!editingList) return;
    const trimmedTitle = editTitle.trim();
    if (!trimmedTitle) {
      notifyError("Missing title", "Give your list a name.");
      return;
    }
    setSavingEdit(true);
    try {
      await updateList({
        listId: editingList._id,
        title: trimmedTitle,
        description: editDescription.trim() || null,
        isPublic: editIsPublic,
        commentsEnabled: editCommentsEnabled,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setEditingList(null);
    } catch (error) {
      notifyError("Could not save changes", getUserFacingApiErrorMessage(error) ?? String(error));
    } finally {
      setSavingEdit(false);
    }
  }, [editCommentsEnabled, editDescription, editIsPublic, editTitle, editingList, updateList]);

  const handleDelete = useCallback(
    (list: any) => {
      confirmAction({
        title: "Delete list",
        message: `Are you sure you want to delete "${list.title}"? This cannot be undone.`,
        confirmLabel: "Delete",
        destructive: true,
        onConfirm: () => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          deleteList({ listId: list._id }).catch((error: unknown) => {
            notifyError("Could not delete list", String(error));
          });
        },
      });
    },
    [deleteList],
  );

  const handleUnfollow = useCallback(
    (list: any) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      unfollowList({ listId: list._id }).catch((error: unknown) => {
        notifyError("Could not unfollow list", String(error));
      });
    },
    [unfollowList],
  );

  const openList = useCallback((list: any) => {
    if (typeof list._id !== "string" || list._id.startsWith("optimistic:")) {
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    guardedPush(`/list/${list._id}`);
  }, []);

  const ownListActions: ActionSheetOption[] = useMemo(() => {
    if (!selectedList) return [];
    return [
      {
        label: "Edit list",
        icon: "pencil-outline",
        onPress: () => openEdit(selectedList),
      },
      {
        label: "Delete list",
        icon: "trash-outline",
        destructive: true,
        onPress: () => handleDelete(selectedList),
      },
    ];
  }, [handleDelete, openEdit, selectedList]);

  const followedListActions: ActionSheetOption[] = useMemo(() => {
    if (!followedActionsList) return [];
    const options: ActionSheetOption[] = [
      {
        label: "Unfollow list",
        icon: "bookmark-outline",
        destructive: true,
        onPress: () => handleUnfollow(followedActionsList),
      },
    ];
    if (followedActionsList.owner?._id) {
      options.unshift({
        label: "View creator",
        icon: "person-circle-outline",
        onPress: () => guardedPush(`/profile/${followedActionsList.owner._id}`),
      });
    }
    return options;
  }, [followedActionsList, handleUnfollow]);

  const renderOwnList = useCallback(
    (item: any) => {
      // Optimistic inserts have no real id yet — no link, no actions.
      const hasRealId =
        typeof item._id === "string" && !item._id.startsWith("optimistic:");
      return (
        <CardHoverActions
          key={item._id}
          onOpenActions={() => {
            if (!hasRealId) return;
            setSelectedList(item);
            setActionsVisible(true);
          }}
        >
          <FanPreviewCard
            title={item.title}
            accent={item.isPublic ? accent.ramp[400] : LIST_ACCENTS.private}
            posters={Array.isArray(item.previewPosters) ? item.previewPosters : []}
            meta={formatListMeta(item)}
            cornerIcon={
              item.isSmartList ? "sparkles" : item.isPublic ? undefined : "lock-closed"
            }
            width={listCardWidth}
            height={LIST_CARD_HEIGHT}
            accessibilityLabel={`Open list ${item.title}`}
            {...(hasRealId ? { href: `/list/${item._id}` as Href } : null)}
            onPress={
              hasRealId
                ? () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
                : () => openList(item)
            }
            onLongPress={() => {
              if (!hasRealId) return;
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              setSelectedList(item);
              setActionsVisible(true);
            }}
          />
        </CardHoverActions>
      );
    },
    [accent, listCardWidth, openList],
  );

  const renderFollowedList = useCallback(
    (item: any) => {
      const hasRealId =
        typeof item._id === "string" && !item._id.startsWith("optimistic:");
      return (
        <CardHoverActions
          key={item._id}
          onOpenActions={() => setFollowedActionsList(item)}
        >
          <FanPreviewCard
            title={item.title}
            accent={LIST_ACCENTS.followed}
            posters={Array.isArray(item.previewPosters) ? item.previewPosters : []}
            meta={[
              item.ownerName ? `by ${item.ownerName}` : null,
              formatListMeta(item) || null,
            ]
              .filter(Boolean)
              .join(" · ")}
            width={listCardWidth}
            height={LIST_CARD_HEIGHT}
            accessibilityLabel={`Open list ${item.title}${item.ownerName ? ` by ${item.ownerName}` : ""}`}
            {...(hasRealId ? { href: `/list/${item._id}` as Href } : null)}
            onPress={
              hasRealId
                ? () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
                : () => openList(item)
            }
            onLongPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              setFollowedActionsList(item);
            }}
          />
        </CardHoverActions>
      );
    },
    [listCardWidth, openList],
  );

  return (
    <Screen scroll webMaxWidth={WEB_PAGE_MAX_WIDTH}>
      <ReadingHeader title="Lists" action={
        <Pressable onPress={toggleForm} accessibilityRole="button" accessibilityLabel="Create a list"
          className="min-h-[44px] flex-row items-center gap-1 rounded-full bg-white px-4 active:opacity-75">
          <Ionicons name="add" size={18} color="#0D0F14" />
          <Text className="text-[15px] font-bold text-[#0D0F14]">New</Text>
        </Pressable>
      } />
      <SheetFrame title="New list" visible={showForm} onClose={toggleForm} busy={creating}>
        <ListForm
          title={title}
          description={description}
          isPublic={isPublic}
          commentsEnabled={commentsEnabled}
          saving={creating}
          submitLabel="Create"
          savingLabel="Creating..."
          autoFocus
          onChangeTitle={setTitle}
          onChangeDescription={setDescription}
          onToggleVisibility={() => setIsPublic((prev) => !prev)}
          onToggleComments={() => setCommentsEnabled((prev) => !prev)}
          onSubmit={handleCreate}
        />
      </SheetFrame>
      <View className="px-6 pb-8">
        {/* ── Your lists ── */}
        <View className="mt-6">
          <Text className="mb-4 text-[22px] font-bold tracking-tight text-text-primary">
            Your lists
          </Text>
          {lists.length > 0 ? (
            <>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
                {lists.map(renderOwnList)}
              </View>
              {status === "CanLoadMore" ? (
                <Pressable
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    loadMore(20);
                  }}
                  className="mt-3 self-center rounded-full border border-dark-border px-5 py-2.5 active:bg-dark-hover"
                >
                  <Text className="text-xs font-semibold text-text-secondary">
                    Load more
                  </Text>
                </Pressable>
              ) : null}
            </>
          ) : status === "LoadingFirstPage" && isAuthenticated ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
              {[0, 1, 2, 3].map((index) => (
                <View key={index} style={{ width: listCardWidth, height: LIST_CARD_HEIGHT }} className="gap-3">
                  <ShimmerBlock width="100%" height={104} radius={8} />
                  <ShimmerBlock width="85%" height={18} radius={4} />
                  <ShimmerBlock width="48%" height={14} radius={4} />
                </View>
              ))}
            </View>
          ) : (
            <EmptyState
              icon="albums-outline"
              title="No lists yet"
              description="Tap New to group shows you want to revisit or share."
            />
          )}
        </View>

        {/* ── Following ── */}
        {followedLists.length > 0 ? (
          <View className="mt-8">
            <Text className="mb-4 text-[22px] font-bold tracking-tight text-text-primary">
              Following
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
              {followedLists.map(renderFollowedList)}
            </View>
            {followedStatus === "CanLoadMore" ? (
              <Pressable
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  loadMoreFollowed(20);
                }}
                className="mt-3 self-center rounded-full border border-dark-border px-5 py-2.5 active:bg-dark-hover"
              >
                <Text className="text-xs font-semibold text-text-secondary">
                  Load more
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>

      {/* ── Own list actions ── */}
      <ActionSheet
        visible={actionsVisible}
        onClose={() => setActionsVisible(false)}
        title={selectedList?.title}
        options={ownListActions}
      />

      {/* ── Followed list actions ── */}
      <ActionSheet
        visible={Boolean(followedActionsList)}
        onClose={() => setFollowedActionsList(null)}
        title={followedActionsList?.title}
        options={followedListActions}
      />

      {/* ── Edit sheet ── */}
      <SheetFrame title="Edit list" visible={Boolean(editingList)} onClose={() => setEditingList(null)} busy={savingEdit}>
        <ListForm
          title={editTitle}
          description={editDescription}
          isPublic={editIsPublic}
          commentsEnabled={editCommentsEnabled}
          saving={savingEdit}
          submitLabel="Save"
          savingLabel="Saving..."
          onChangeTitle={setEditTitle}
          onChangeDescription={setEditDescription}
          onToggleVisibility={() => setEditIsPublic((prev) => !prev)}
          onToggleComments={() => setEditCommentsEnabled((prev) => !prev)}
          onSubmit={handleSaveEdit}
        />
      </SheetFrame>
    </Screen>
  );
}
