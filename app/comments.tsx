import { useCallback, useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";
import { Ionicons } from "@expo/vector-icons";
import { Redirect, router, useLocalSearchParams } from "expo-router";

import { ActionSheet, type ActionSheetOption } from "../components/ActionSheet";
import {
  CommentComposer,
  CommentThreadList,
  useCommentThread,
} from "../components/Comments";
import { LikeButton } from "../components/LikeButton";
import { GlassPressable } from "../components/NativeGlass";
import { ReportModal } from "../components/ReportModal";
import { Screen } from "../components/Screen";
import { api } from "../lib/plotlist/api";
import { useAuth, useMutation } from "../lib/plotlist/react";
import { commentAuthorLabel, type CommentTargetType } from "../lib/comments";
import { notify, notifyError } from "../lib/dialogs";
import { SHOW_BACK_BUTTON } from "../lib/webLayout";

function CommentsThread({
  targetType,
  targetId,
  autoFocusComposer,
}: {
  targetType: CommentTargetType;
  targetId: string;
  autoFocusComposer: boolean;
}) {
  const thread = useCommentThread(targetType, targetId);

  const report = useMutation(api.reports.create);
  const [reportCommentId, setReportCommentId] = useState<string | null>(null);
  const handleReportComment = useCallback(
    async (reason?: string) => {
      if (!reportCommentId) return;
      try {
        await report({ targetType: "comment", targetId: reportCommentId, reason });
        notify("Report submitted", "Thanks — we'll take a look.");
      } catch {
        notifyError("Couldn't submit report", "Check your connection and try again.");
      }
    },
    [report, reportCommentId],
  );

  return (
    <>
      <ScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 24, paddingVertical: 12 }}
      >
        <CommentThreadList thread={thread} onReport={setReportCommentId} />
      </ScrollView>

      {/* Pinned composer: the KeyboardAvoidingView above lifts it with the
          keyboard, chat-style; its own padding keeps a breathing gap. */}
      <View className="border-t border-dark-border bg-dark-bg px-5 pb-3 pt-3">
        <CommentComposer
          viewer={thread.me}
          isAuthenticated={thread.isAuthenticated}
          onSubmit={thread.submit}
          autoFocus={autoFocusComposer}
          replyingToLabel={thread.replyTo ? commentAuthorLabel(thread.replyTo.author) : null}
          onCancelReply={() => thread.setReplyTo(null)}
        />
      </View>

      <ReportModal
        visible={reportCommentId !== null}
        onClose={() => setReportCommentId(null)}
        onSubmit={handleReportComment}
      />
    </>
  );
}

// Standalone comments thread for watch logs, which have no detail screen of
// their own — this doubles as the place to like or report one. Lists and
// reviews host their comments inline on their detail screens now, so old
// links to those threads redirect there.
export default function CommentsScreen() {
  const params = useLocalSearchParams();
  const targetType: CommentTargetType | null = params.targetType === "log" ? "log" : null;
  const targetId = typeof params.targetId === "string" ? params.targetId : "";
  const autoFocusComposer = params.focus === "1";
  const { isAuthenticated } = useAuth();

  const report = useMutation(api.reports.create);
  const [showReport, setShowReport] = useState(false);
  const [showLogMenu, setShowLogMenu] = useState(false);
  const handleReport = useCallback(
    async (reason?: string) => {
      if (!targetType || !targetId) return;
      try {
        await report({ targetType, targetId, reason });
        notify("Report submitted", "Thanks — we'll take a look.");
      } catch {
        notifyError("Couldn't submit report", "Check your connection and try again.");
      }
    },
    [report, targetId, targetType],
  );

  // Watch logs have no detail screen, so this thread doubles as the place to
  // like or report one; reviews and lists keep those actions on their own
  // screens.
  const showLogActions = targetType === "log" && Boolean(targetId);
  const logMenuOptions: ActionSheetOption[] = useMemo(
    () => [
      {
        label: "Report watch log",
        icon: "flag-outline",
        destructive: true,
        onPress: () => setShowReport(true),
      },
    ],
    [],
  );

  // List and review threads moved inline onto their detail screens.
  if (params.targetType === "list" && targetId) {
    return <Redirect href={`/list/${targetId}`} />;
  }
  if (params.targetType === "review" && targetId) {
    return <Redirect href={`/review/${targetId}`} />;
  }

  return (
    <Screen>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View className="flex-row items-center px-4 pt-2 pb-1">
          {SHOW_BACK_BUTTON ? (
            <GlassPressable
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              router.back();
            }}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            radius={20}
            variant="control"
            contentStyle={{
              alignItems: "center",
              height: 40,
              justifyContent: "center",
              width: 40,
            }}
          >
            <Ionicons name="chevron-back" size={20} color="#F1F3F7" />
          </GlassPressable>
          ) : null}
          <Text accessibilityRole="header" className="flex-1 text-[22px] font-bold tracking-tight text-text-primary">Comments</Text>
          {showLogActions ? (
            <View className="flex-row items-center gap-2">
              <LikeButton targetType="log" targetId={targetId} />
              {isAuthenticated ? (
                <Pressable
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    setShowLogMenu(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Watch log options"
                  className="h-11 w-11 items-center justify-center rounded-full bg-dark-elevated active:bg-dark-hover"
                >
                  <Ionicons name="ellipsis-horizontal" size={16} color="#9BA1B0" />
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>

        {targetType && targetId ? (
          <CommentsThread
            targetType={targetType}
            targetId={targetId}
            autoFocusComposer={autoFocusComposer}
          />
        ) : (
          <View className="flex-1 items-center justify-center px-8">
            <Text className="text-center text-base text-text-tertiary">
              This conversation is no longer available.
            </Text>
          </View>
        )}
      </KeyboardAvoidingView>

      <ActionSheet
        visible={showLogMenu}
        onClose={() => setShowLogMenu(false)}
        title="Watch log"
        options={logMenuOptions}
      />
      <ReportModal
        visible={showReport}
        onClose={() => setShowReport(false)}
        onSubmit={handleReport}
      />
    </Screen>
  );
}
