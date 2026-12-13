import type { PlotlistFunctionReference } from "./types";

function ref<Kind extends "query" | "mutation" | "action">(
  kind: Kind,
  name: string,
): PlotlistFunctionReference<Kind> {
  return { __kind: kind, __name: name };
}

export function getFunctionName(fn: unknown) {
  const name = (fn as { __name?: unknown })?.__name;
  if (typeof name !== "string") {
    throw new Error("Invalid Plotlist API function reference");
  }
  return name;
}

export const api = {
  auth: {
    isAuthenticated: ref("query", "auth:isAuthenticated"),
  },
  phone: {
    startVerification: ref("action", "phone:startVerification"),
    attachVerified: ref("action", "phone:attachVerified"),
  },
  users: {
    ensureProfile: ref("mutation", "users:ensureProfile"),
    updateProfile: ref("mutation", "users:updateProfile"),
    updatePrivacy: ref("mutation", "users:updatePrivacy"),
    setOnboardingStep: ref("mutation", "users:setOnboardingStep"),
    deleteAccount: ref("mutation", "users:deleteAccount"),
    me: ref("query", "users:me"),
    exportData: ref("query", "users:exportData"),
    suggested: ref("query", "users:suggested"),
    profile: ref("query", "users:profile"),
    search: ref("query", "users:search"),
    getShowsById: ref("query", "users:getShowsById"),
  },
  storage: {
    generateUploadUrl: ref("mutation", "storage:generateUploadUrl"),
    getUrl: ref("query", "storage:getUrl"),
  },
  contacts: {
    clearSync: ref("mutation", "contacts:clearSync"),
    sendInvite: ref("mutation", "contacts:sendInvite"),
    syncSnapshot: ref("action", "contacts:syncSnapshot"),
    getStatus: ref("query", "contacts:getStatus"),
    getMatches: ref("query", "contacts:getMatches"),
    getInviteCandidates: ref("query", "contacts:getInviteCandidates"),
    searchInviteCandidates: ref("query", "contacts:searchInviteCandidates"),
  },
  follows: {
    follow: ref("mutation", "follows:follow"),
    unfollow: ref("mutation", "follows:unfollow"),
    isFollowing: ref("query", "follows:isFollowing"),
    getRelationship: ref("query", "follows:getRelationship"),
    listFollowersDetailed: ref("query", "follows:listFollowersDetailed"),
    listFollowingDetailed: ref("query", "follows:listFollowingDetailed"),
    listMutualFollowers: ref("query", "follows:listMutualFollowers"),
  },
  followRequests: {
    listIncoming: ref("query", "followRequests:listIncoming"),
    getIncomingCount: ref("query", "followRequests:getIncomingCount"),
    accept: ref("mutation", "followRequests:accept"),
    decline: ref("mutation", "followRequests:decline"),
  },
  blocks: {
    list: ref("query", "blocks:list"),
    block: ref("mutation", "blocks:block"),
    unblock: ref("mutation", "blocks:unblock"),
  },
  likes: {
    toggle: ref("mutation", "likes:toggle"),
    getForUserTarget: ref("query", "likes:getForUserTarget"),
    listForTarget: ref("query", "likes:listForTarget"),
  },
  comments: {
    add: ref("mutation", "comments:add"),
    deleteComment: ref("mutation", "comments:deleteComment"),
    listForTarget: ref("query", "comments:listForTarget"),
  },
  shows: {
    get: ref("query", "shows:get"),
    search: ref("query", "shows:search"),
    searchCatalog: ref("action", "shows:searchCatalog"),
    getHomeCatalog: ref("action", "shows:getHomeCatalog"),
    getSearchDiscover: ref("action", "shows:getSearchDiscover"),
    getTmdbList: ref("action", "shows:getTmdbList"),
    ingestFromCatalog: ref("action", "shows:ingestFromCatalog"),
    getExtendedDetails: ref("action", "shows:getExtendedDetails"),
    getSeasonDetails: ref("action", "shows:getSeasonDetails"),
    getImdbRatings: ref("action", "shows:getImdbRatings"),
    getEpisodeFriendWatchers: ref("query", "shows:getEpisodeFriendWatchers"),
  },
  people: {
    getDetails: ref("action", "people:getDetails"),
  },
  watchStates: {
    setStatus: ref("mutation", "watchStates:setStatus"),
    removeStatus: ref("mutation", "watchStates:removeStatus"),
    getCounts: ref("query", "watchStates:getCounts"),
    getForShow: ref("query", "watchStates:getForShow"),
    listForUser: ref("query", "watchStates:listForUser"),
    listForUserDetailed: ref("query", "watchStates:listForUserDetailed"),
    listPublicWatchlistDetailed: ref("query", "watchStates:listPublicWatchlistDetailed"),
  },
  watchLogs: {
    logWatch: ref("mutation", "watchLogs:logWatch"),
    updateLog: ref("mutation", "watchLogs:updateLog"),
    deleteLog: ref("mutation", "watchLogs:deleteLog"),
    listActivityForUser: ref("query", "watchLogs:listActivityForUser"),
    listForShow: ref("query", "watchLogs:listForShow"),
  },
  watchStats: {
    getInsights: ref("query", "watchStats:getInsights"),
  },
  episodeProgress: {
    getUpNext: ref("query", "episodeProgress:getUpNext"),
    getContinue: ref("query", "episodeProgress:getContinue"),
    getProgressForShow: ref("query", "episodeProgress:getProgressForShow"),
    markEpisodeWatched: ref("mutation", "episodeProgress:markEpisodeWatched"),
    markWatchedUpTo: ref("mutation", "episodeProgress:markWatchedUpTo"),
    toggleEpisode: ref("mutation", "episodeProgress:toggleEpisode"),
    markSeasonWatched: ref("mutation", "episodeProgress:markSeasonWatched"),
    unmarkSeasonWatched: ref("mutation", "episodeProgress:unmarkSeasonWatched"),
  },
  reviews: {
    create: ref("mutation", "reviews:create"),
    rateEpisode: ref("mutation", "reviews:rateEpisode"),
    removeEpisodeRating: ref("mutation", "reviews:removeEpisodeRating"),
    deleteReview: ref("mutation", "reviews:deleteReview"),
    getDetailed: ref("query", "reviews:getDetailed"),
    listForShowDetailed: ref("query", "reviews:listForShowDetailed"),
    listForEpisodeDetailed: ref("query", "reviews:listForEpisodeDetailed"),
    listForUserDetailed: ref("query", "reviews:listForUserDetailed"),
    getMyEpisodeRatings: ref("query", "reviews:getMyEpisodeRatings"),
    getEpisodeStats: ref("query", "reviews:getEpisodeStats"),
    getShowStats: ref("query", "reviews:getShowStats"),
  },
  lists: {
    create: ref("mutation", "lists:create"),
    createFromVibe: ref("mutation", "lists:createFromVibe"),
    update: ref("mutation", "lists:update"),
    deleteList: ref("mutation", "lists:deleteList"),
    follow: ref("mutation", "lists:follow"),
    unfollow: ref("mutation", "lists:unfollow"),
    get: ref("query", "lists:get"),
    listForUser: ref("query", "lists:listForUser"),
    listPublicForUser: ref("query", "lists:listPublicForUser"),
    listFollowedByUser: ref("query", "lists:listFollowedByUser"),
  },
  listItems: {
    toggle: ref("mutation", "listItems:toggle"),
    reorder: ref("mutation", "listItems:reorder"),
    listDetailed: ref("query", "listItems:listDetailed"),
    getShowMembership: ref("query", "listItems:getShowMembership"),
  },
  feed: {
    listForUser: ref("query", "feed:listForUser"),
  },
  trending: {
    shows: ref("query", "trending:shows"),
    mostReviewed: ref("query", "trending:mostReviewed"),
  },
  embeddings: {
    getViewerTastePreferences: ref("query", "embeddings:getViewerTastePreferences"),
    saveViewerTastePreferences: ref("action", "embeddings:saveViewerTastePreferences"),
    getPersonalizedRecommendations: ref("action", "embeddings:getPersonalizedRecommendations"),
    getHomeRecommendationRails: ref("action", "embeddings:getHomeRecommendationRails"),
    getSimilarTasteUsers: ref("action", "embeddings:getSimilarTasteUsers"),
    getListsFromSimilarTasteUsers: ref("action", "embeddings:getListsFromSimilarTasteUsers"),
    getSmartLists: ref("action", "embeddings:getSmartLists"),
    getSimilarShows: ref("action", "embeddings:getSimilarShows"),
    getShowFacets: ref("query", "embeddings:getShowFacets"),
    getShowTasteSocialProof: ref("action", "embeddings:getShowTasteSocialProof"),
    getProfileTasteExperience: ref("action", "embeddings:getProfileTasteExperience"),
    searchByVibe: ref("action", "embeddings:searchByVibe"),
    askPlotlist: ref("action", "embeddings:askPlotlist"),
    getAskStatus: ref("query", "embeddings:getAskStatus"),
    searchMemory: ref("action", "embeddings:searchMemory"),
    getFacetBrowse: ref("action", "embeddings:getFacetBrowse"),
    getFacetPreviews: ref("action", "embeddings:getFacetPreviews"),
    getFacetShows: ref("action", "embeddings:getFacetShows"),
  },
  catchup: {
    getBrief: ref("action", "catchup:getBrief"),
    getStatus: ref("query", "catchup:getStatus"),
  },
  blends: {
    getBlend: ref("action", "blends:getBlend"),
    getStatus: ref("query", "blends:getStatus"),
  },
  releaseCalendar: {
    refreshForMe: ref("action", "releaseCalendar:refreshForMe"),
    getHomePreview: ref("query", "releaseCalendar:getHomePreview"),
    listForMe: ref("query", "releaseCalendar:listForMe"),
    getIcalFeedUrl: ref("query", "releaseCalendar:getIcalFeedUrl"),
  },
  reports: {
    create: ref("mutation", "reports:create"),
    resolve: ref("mutation", "reports:resolve"),
    listOpen: ref("query", "reports:listOpen"),
  },
  traktImport: {
    getStatus: ref("query", "traktImport:getStatus"),
    cancel: ref("mutation", "traktImport:cancel"),
    startDeviceAuth: ref("action", "traktImport:startDeviceAuth"),
    pollDeviceAuth: ref("action", "traktImport:pollDeviceAuth"),
    disconnect: ref("action", "traktImport:disconnect"),
    start: ref("action", "traktImport:start"),
    tick: ref("action", "traktImport:tick"),
  },
  notifications: {
    list: ref("query", "notifications:list"),
    getUnreadCount: ref("query", "notifications:getUnreadCount"),
    getPreferences: ref("query", "notifications:getPreferences"),
    registerPushToken: ref("mutation", "notifications:registerPushToken"),
    unregisterPushToken: ref("mutation", "notifications:unregisterPushToken"),
    markRead: ref("mutation", "notifications:markRead"),
    markAllRead: ref("mutation", "notifications:markAllRead"),
    markUnread: ref("mutation", "notifications:markUnread"),
    remove: ref("mutation", "notifications:remove"),
    updatePreferences: ref("mutation", "notifications:updatePreferences"),
    muteShow: ref("mutation", "notifications:muteShow"),
    unmuteShow: ref("mutation", "notifications:unmuteShow"),
    getMutedShowIds: ref("query", "notifications:getMutedShowIds"),
    getMutedShows: ref("query", "notifications:getMutedShows"),
  },
};
