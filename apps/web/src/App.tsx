import { App as CapApp } from "@capacitor/app";
import type {
  MetricCategory,
  ScoringPresetId,
  ScoringRuleset,
} from "@fantasy-fitness/scoring-engine";
import { onAuthStateChanged } from "firebase/auth";
import {
  Award,
  Check,
  Copy,
  LogIn,
  LogOut,
  RotateCcw,
  Settings,
  Shield,
  Ticket,
  Trophy,
  Watch,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AllyAndSyncView } from "./components/AllyAndSyncView.js";
import { LeaguesView } from "./components/LeaguesView.js";
import { LoginView } from "./components/LoginView.js";
import { MatchupView } from "./components/MatchupView.js";
import { MobileAppCallout } from "./components/MobileAppCallout.js";
import { PrivacyModal } from "./components/PrivacyModal.js";
import { ScoreboardTicker } from "./components/ScoreboardTicker.js";
import { type ProfileSaveResult, SettingsView } from "./components/SettingsView.js";
import { StandingsView } from "./components/StandingsView.js";
import { SyncOnboardingView } from "./components/SyncOnboardingView.js";
import {
  ApiClientError,
  blockUser,
  createPrivateLeague,
  deleteLeague,
  deleteLeagueMessage,
  deleteMyAccount,
  dropLeagueMember,
  fetchIrPreview,
  fetchLeagueDetail,
  fetchMyProfile,
  fetchMySyncStatus,
  fetchPublicConfig,
  fetchStandings,
  fetchWeekMatchups,
  getMyMetrics,
  joinPrivateLeague,
  leaveLeague,
  listBlockedUsers,
  listInvites,
  listLeagueMessages,
  listMyLeagues,
  listSyncTokens,
  lockLeagueSchedule,
  mintInvite,
  postLeagueMessage,
  postMockWatchSync,
  previewLeagueInvite,
  publishNextRuleset,
  purgeAllMyHealthData,
  reportLeagueMessage,
  revokeInvite,
  revokeSyncToken,
  saveAllyPick,
  toggleLeagueMessageReaction,
  triggerIrPass,
  unblockUser,
  updateLeagueSettings,
  updateMyProfile,
  updateMyTeamName,
} from "./lib/api.js";
import {
  applyDemoIrPass,
  DEMO_USER_ID,
  type DemoState,
  deleteDemoMessage,
  getDemoIrPreview,
  getDemoLeagueDetail,
  getDemoMatchups,
  getDemoMessages,
  getDemoStandings,
  loadDemoState,
  postDemoMessage,
  publishDemoRuleset,
  resetDemoState,
  saveDemoAllyPick,
  toggleDemoMessageReaction,
} from "./lib/demo-engine.js";
import {
  type AuthSession,
  consumeGoogleRedirectResult,
  formatAuthErrorWithFallback,
  getFirebaseAuth,
  signInWithApple,
  signInWithGoogle,
  signOutGoogle,
} from "./lib/firebase.js";
import {
  clearLastLeague,
  pickLeagueId,
  readLastLeague,
  writeLastLeague,
} from "./lib/last-league.js";
import { setMockWatchHandler } from "./lib/mock-watch.js";
import {
  buildJoinShareUrl,
  extractJoinCodeFromSearch,
  extractTabFromSearch,
  formatCalendarDate,
  isDemoHostLocation,
  isInAppWebView,
  runWithFreshToken as runWithFreshTokenHelper,
  shouldAutoEnterLeague,
} from "./lib/mvp-helpers.js";
import {
  checkNativeHealthAvailability,
  openNativeHealthSettings,
  requestNativeHealthPermissions,
  syncNativeWatchHealth,
} from "./lib/native-health.js";
import {
  clearAllNativeWatchPrefs,
  getLastNativeSyncAt,
  getNativeDeviceSyncLabel,
  getNativePlatform,
  getNativeWatchConnected,
  getPublicAppOrigin,
  getSelectedWatchBrand,
  isNativeApp,
  type NativePlatformName,
  setSelectedWatchBrand,
  type WatchBrandId,
} from "./lib/native-platform.js";
import {
  coerceTab,
  computeVisibleTabs,
  landingTab,
  type NavInput,
  type NavMode,
} from "./lib/navigation.js";
import type {
  AllowedMessageReaction,
  AppTab,
  BlockedUserRecord,
  InvitePreviewResponse,
  InviteSummary,
  IrPreviewResponse,
  LeagueDetailResponse,
  LeagueMessageRecord,
  LeagueRecord,
  MatchupsResponse,
  PersonalSnapshotEntry,
  PersonalWorkoutEntry,
  PublicServerConfig,
  StandingsResponse,
  SyncVerificationStatus,
  UpdateLeagueSettingsPayload,
  UserProfilePatch,
  UserProfileRecord,
} from "./lib/types.js";

const PENDING_JOIN_STORAGE_KEY = "ff_pending_join_code";

function persistPendingJoinCode(code: string) {
  try {
    window.sessionStorage.setItem(PENDING_JOIN_STORAGE_KEY, code);
  } catch {
    // Ignore storage access errors in private browsing.
  }
  try {
    window.localStorage.setItem(PENDING_JOIN_STORAGE_KEY, code);
  } catch {
    // Ignore storage access errors in private browsing.
  }
}

function getInitialPendingJoinCode(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  const fromUrl = extractJoinCodeFromSearch(window.location.search);
  if (fromUrl && fromUrl.length <= 128 && !/\s/.test(fromUrl)) {
    persistPendingJoinCode(fromUrl);
    return fromUrl;
  }
  try {
    const fromSession = window.sessionStorage.getItem(PENDING_JOIN_STORAGE_KEY);
    if (fromSession) return fromSession;
  } catch {
    // Ignore storage access errors in private browsing.
  }
  try {
    return window.localStorage.getItem(PENDING_JOIN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function runWithFreshToken<T>(
  currentSession: AuthSession,
  fn: (token: string) => Promise<T>,
): Promise<T> {
  return runWithFreshTokenHelper(
    (forceRefresh) => currentSession.getToken(forceRefresh),
    fn,
    (err) => err instanceof ApiClientError && err.status === 401,
  );
}

const CATEGORY_DISPLAY_NAMES: Record<MetricCategory, string> = {
  steps: "Steps",
  sleep: "Sleep Quality",
  zone2Minutes: "Zone 2 Aerobic",
  activeMinutes: "Active Minutes",
};

export interface AppProps {
  /** Optional overrides used for deterministic SSR tests. */
  isNativeOverride?: boolean | undefined;
  platformOverride?: NativePlatformName | undefined;
}

export function App({ isNativeOverride, platformOverride }: AppProps = {}) {
  const localhostPlatformParam: NativePlatformName | null = (() => {
    if (typeof window === "undefined" || isNativeOverride !== undefined) return null;
    const host = window.location.hostname.trim().toLowerCase();
    if (host !== "localhost" && host !== "127.0.0.1") return null;
    try {
      const p = new URLSearchParams(window.location.search).get("platform")?.trim().toLowerCase();
      return p === "ios" || p === "android" ? p : null;
    } catch {
      return null;
    }
  })();
  const [serverConfig, setServerConfig] = useState<PublicServerConfig | null>(null);
  // Staging (ENABLE_MOCK_WATCH) previews the mobile app UI in any browser, fed by
  // sample watch data. `?platform=android` switches shells; `?platform=web` opts out.
  const stagingPreviewPlatform: NativePlatformName | null = (() => {
    if (typeof window === "undefined" || isNativeOverride !== undefined) return null;
    if (serverConfig?.features.mockWatch !== true || isNativeApp()) return null;
    try {
      const p = new URLSearchParams(window.location.search).get("platform")?.trim().toLowerCase();
      if (p === "web") return null;
      return p === "android" ? "android" : "ios";
    } catch {
      return "ios";
    }
  })();
  const previewPlatform = localhostPlatformParam ?? stagingPreviewPlatform;
  const isNative = isNativeOverride ?? (previewPlatform !== null ? true : isNativeApp());
  const activePlatform = platformOverride ?? previewPlatform ?? getNativePlatform();
  /** True when showing the mobile UI in a browser (no native health plugin available). */
  const isMockWatchPreview =
    isNativeOverride === undefined &&
    stagingPreviewPlatform !== null &&
    serverConfig?.features.mockWatch === true;
  const isDemoHost = isDemoHostLocation(
    typeof window !== "undefined" ? window.location.hostname : "",
    typeof window !== "undefined" ? window.location.search : "",
    serverConfig?.hostMode,
    { isNative: isNativeOverride ?? isNativeApp() },
  );
  const isWebViewer = !isNative && !isDemoHost;
  const [activeTab, setActiveTab] = useState<AppTab>(() => {
    if (typeof window === "undefined") {
      return isNative ? "leagues" : "matchup";
    }
    const fromUrl = extractTabFromSearch(window.location.search);
    if (fromUrl) {
      return fromUrl;
    }
    if (
      !isNative ||
      isDemoHostLocation(window.location.hostname, window.location.search, undefined, {
        isNative: isNativeOverride ?? isNativeApp(),
      })
    ) {
      return "matchup";
    }
    return "leagues";
  });
  const [authSettled, setAuthSettled] = useState<boolean>(false);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [demoState, setDemoState] = useState<DemoState>(() => loadDemoState());
  const [demoOptIn, setDemoOptIn] = useState<boolean>(false);
  const [workspaceLoading, setWorkspaceLoading] = useState<boolean>(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncVerificationStatus | null>(null);
  const [selectedWatchBrand, setSelectedWatchBrandState] = useState<WatchBrandId>(() =>
    activePlatform === "android" ? "pixel_watch" : "apple_watch",
  );
  const [awaitingOnboardingContinue, setAwaitingOnboardingContinue] = useState<boolean>(false);
  const [pullCheckResult, setPullCheckResult] = useState<{
    lastPullNoData: boolean;
    lastPullError: string | null;
  }>({ lastPullNoData: false, lastPullError: null });

  const [selectedWeek, setSelectedWeek] = useState<number>(3);
  const [includeProvisional, setIncludeProvisional] = useState<boolean>(false);

  const [liveLeagues, setLiveLeagues] = useState<LeagueRecord[]>([]);
  const [activeLeagueId, setActiveLeagueId] = useState<string>("lg_demo");
  const [liveDetail, setLiveDetail] = useState<LeagueDetailResponse | null>(null);
  const [liveMatchups, setLiveMatchups] = useState<MatchupsResponse | null>(null);
  const [liveStandings, setLiveStandings] = useState<StandingsResponse | null>(null);
  const [liveInvites, setLiveInvites] = useState<InviteSummary[]>([]);
  const [liveChatMessages, setLiveChatMessages] = useState<LeagueMessageRecord[]>([]);
  const [blockedUsers, setBlockedUsers] = useState<BlockedUserRecord[]>([]);
  const [myProfile, setMyProfile] = useState<UserProfileRecord | null>(null);
  const [chatLoading, setChatLoading] = useState<boolean>(false);
  const [chatWeekFilter, setChatWeekFilter] = useState<"week" | "all">("week");
  const [liveAllyPicks, setLiveAllyPicks] = useState<
    Record<string, { targetUserId: string; metricCategory: MetricCategory }>
  >({});

  const [personalMetrics, setPersonalMetrics] = useState<PersonalSnapshotEntry[]>([]);
  const [personalWorkouts, setPersonalWorkouts] = useState<PersonalWorkoutEntry[]>([]);
  const [metricsRange, setMetricsRange] = useState<{ from: string; to: string } | null>(null);

  const [pendingJoinCode, setPendingJoinCode] = useState<string | null>(() =>
    getInitialPendingJoinCode(),
  );
  const [invitePreview, setInvitePreview] = useState<InvitePreviewResponse | null>(null);
  const [invitePreviewLoading, setInvitePreviewLoading] = useState<boolean>(false);
  const [pendingJoinTeamName, setPendingJoinTeamName] = useState<string>("");
  const [launchpadJoinCode, setLaunchpadJoinCode] = useState<string>("");
  const [privacyModalOpen, setPrivacyModalOpen] = useState<boolean>(false);
  const [webViewCopied, setWebViewCopied] = useState<boolean>(false);
  const [watchBannerDismissed, setWatchBannerDismissed] = useState<boolean>(false);
  const [nativeWatchState, setNativeWatchState] = useState<{
    connected: boolean;
    lastSyncedAt: string | null;
    permissionDenied: boolean;
    availabilityReason: string | null;
    syncing: boolean;
  }>({
    connected: false,
    lastSyncedAt: null,
    permissionDenied: false,
    availabilityReason: null,
    syncing: false,
  });

  const [freshInviteCode, setFreshInviteCode] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [authFallbackUrl, setAuthFallbackUrl] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState<boolean>(false);

  const sessionRef = useRef<AuthSession | null>(null);
  sessionRef.current = session;
  const includeProvisionalRef = useRef<boolean>(includeProvisional);
  includeProvisionalRef.current = includeProvisional;
  const isDemoHostRef = useRef<boolean>(isDemoHost);
  isDemoHostRef.current = isDemoHost;
  // URL the app was opened with; used once to send signed-in members from the bare root
  // (e.g. the marketing site's "Log in" button) straight into their league.
  const initialLandingRef = useRef<{ pathname: string; search: string } | null>(
    typeof window !== "undefined"
      ? { pathname: window.location.pathname, search: window.location.search }
      : null,
  );
  const autoEnterLeagueHandledRef = useRef<boolean>(false);
  const mainRef = useRef<HTMLElement>(null);
  const lastFocusedTabRef = useRef<AppTab>(activeTab);
  const nativeSyncEpochRef = useRef<number>(0);
  const nativeSyncInFlightRef = useRef<boolean>(false);
  const coldLaunchSyncAttemptedRef = useRef<string | null>(null);
  const prevVerifiedRef = useRef<boolean | null>(null);

  useEffect(() => {
    let active = true;
    let unsubscribeAuth: (() => void) | undefined;
    void fetchPublicConfig()
      .then((cfg) => {
        if (!active) return;
        setServerConfig(cfg);
        if (cfg.authEnabled && cfg.firebase) {
          const auth = getFirebaseAuth(cfg.firebase);
          void consumeGoogleRedirectResult(cfg.firebase)
            .then((redirectSession) => {
              if (!active || !redirectSession) return;
              setSession(redirectSession);
              setBannerSuccess(`Signed in as ${redirectSession.displayName}.`);
            })
            .catch((err: unknown) => {
              if (!active) return;
              const formatted = formatAuthErrorWithFallback(err);
              setBannerError(formatted.message);
              setAuthFallbackUrl(formatted.standaloneUrl);
            });
          unsubscribeAuth = onAuthStateChanged(auth, (fbUser) => {
            if (!active) return;
            if (!fbUser) {
              setSession(null);
              setAuthSettled(true);
              return;
            }
            setSession({
              uid: fbUser.uid,
              displayName: fbUser.displayName?.trim() || "Manager",
              getToken: (forceRefresh?: boolean) => fbUser.getIdToken(forceRefresh),
            });
            setAuthSettled(true);
          });
        } else {
          setAuthSettled(true);
        }
      })
      .catch(() => {
        if (active) {
          setServerConfig({
            authEnabled: false,
            firebase: null,
            features: {
              demoMode: true,
              appleWatchShortcuts: false,
              appleShortcutUrl: null,
              oauth: { strava: false, fitbit: false },
            },
          });
          setAuthSettled(true);
        }
      });
    return () => {
      active = false;
      unsubscribeAuth?.();
    };
  }, []);

  useEffect(() => {
    if (
      serverConfig?.hostMode === "demo" &&
      typeof window !== "undefined" &&
      !extractTabFromSearch(window.location.search) &&
      activeTab === "leagues" &&
      !session
    ) {
      setActiveTab("matchup");
    }
  }, [serverConfig?.hostMode, activeTab, session]);

  // League-aware navigation: a hidden tab can never stay active (deep links, leaving the last
  // league, account switch, demo web "settings" -> "ally-sync"). Primitive deps only.
  const navMode: NavMode = isDemoHost ? "demo-host" : isWebViewer ? "web-viewer" : "app";
  const navSignedIn = session !== null;
  const navLeagueCount = liveLeagues.length;
  // Until the first workspace load for this account has produced a sync status, treat the league
  // list as unsettled so deep links (e.g. ?tab=matchup) are not wiped before leagues arrive.
  const navLoading =
    workspaceLoading || (navSignedIn && navMode !== "demo-host" && syncStatus === null);
  useEffect(() => {
    const input: NavInput = {
      mode: navMode,
      isNative,
      signedIn: navSignedIn,
      leagueCount: navLeagueCount,
      workspaceLoading: navLoading,
    };
    const next = coerceTab(activeTab, input);
    if (next !== activeTab) {
      setActiveTab(next);
    }
  }, [navMode, isNative, navSignedIn, navLeagueCount, navLoading, activeTab]);

  useEffect(() => {
    if (lastFocusedTabRef.current === activeTab) {
      return;
    }
    lastFocusedTabRef.current = activeTab;
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
    mainRef.current?.focus({ preventScroll: true });
  }, [activeTab]);

  useEffect(() => {
    if (!pendingJoinCode) {
      setInvitePreview(null);
      setInvitePreviewLoading(false);
      return;
    }
    let active = true;
    setInvitePreviewLoading(true);
    void previewLeagueInvite(pendingJoinCode)
      .then((preview) => {
        if (active) setInvitePreview(preview);
      })
      .catch((err: unknown) => {
        if (active) {
          setInvitePreview({
            valid: false,
            status: "INVITE_INVALID",
            message: err instanceof Error ? err.message : "Could not verify invite link.",
          });
        }
      })
      .finally(() => {
        if (active) setInvitePreviewLoading(false);
      });
    return () => {
      active = false;
    };
  }, [pendingJoinCode]);

  const isLiveAuthenticated = session !== null && activeLeagueId !== "lg_demo";

  const recordMatchupPick = useCallback(
    (leagueId: string, weekNumber: number, userUid: string, res: MatchupsResponse) => {
      const side = res.matchups.flatMap((m) => [m.home, m.away]).find((s) => s.userId === userUid);
      if (side?.allyFlex.valid && side.allyFlex.targetUserId && side.allyFlex.metricCategory) {
        const pickedTarget = side.allyFlex.targetUserId;
        const pickedCategory = side.allyFlex.metricCategory;
        const key = `${leagueId}:${weekNumber}`;
        setLiveAllyPicks((prev) => ({
          ...prev,
          [key]: { targetUserId: pickedTarget, metricCategory: pickedCategory },
        }));
      }
    },
    [],
  );

  const loadPersonalMetricsWindow = useCallback(
    async (token: string, timeZone: string, isStale?: () => boolean) => {
      const res = await getMyMetrics(token, { timeZone });
      if (isStale?.()) return;
      setPersonalMetrics(res.snapshots);
      setPersonalWorkouts(res.workouts);
      setMetricsRange(res.from && res.to ? { from: res.from, to: res.to } : null);
    },
    [],
  );

  const loadLeagueChat = useCallback(async (token: string, leagueId: string) => {
    setChatLoading(true);
    try {
      const [res, blockedRes] = await Promise.all([
        listLeagueMessages(token, leagueId, { limit: 60 }),
        listBlockedUsers(token).catch(() => null),
      ]);
      const ordered = [...res.messages].sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
      );
      setLiveChatMessages(ordered);
      if (blockedRes !== null) {
        setBlockedUsers(blockedRes.blockedUsers);
      }
    } catch {
      setLiveChatMessages([]);
    } finally {
      setChatLoading(false);
    }
  }, []);

  const refreshLiveWorkspace = useCallback(
    async (
      currentSession: AuthSession,
      targetLeagueId?: string,
      targetWeek?: number,
      provisionalFlag = includeProvisionalRef.current,
    ) => {
      const [leaguesRes, syncRes] = await runWithFreshToken(currentSession, async (tok) =>
        Promise.all([listMyLeagues(tok), fetchMySyncStatus(tok)]),
      );
      if (sessionRef.current?.uid !== currentSession.uid) {
        return null;
      }
      setWorkspaceError(null);
      setLiveLeagues(leaguesRes.leagues);
      setSyncStatus(syncRes);

      const chosenId = pickLeagueId(
        leaguesRes.leagues,
        targetLeagueId,
        readLastLeague(currentSession.uid),
      );
      const fallbackTz =
        leaguesRes.leagues.find((l) => l.leagueId === chosenId)?.timezone ??
        (typeof Intl !== "undefined"
          ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
          : "America/Los_Angeles");

      if (!chosenId) {
        setLiveDetail(null);
        setLiveMatchups(null);
        setLiveStandings(null);
        setLiveInvites([]);
        setLiveChatMessages([]);
        setActiveLeagueId("lg_demo");
        await runWithFreshToken(currentSession, (tok) =>
          loadPersonalMetricsWindow(tok, fallbackTz),
        );
        return leaguesRes.leagues;
      }

      const detail = await runWithFreshToken(currentSession, (tok) =>
        fetchLeagueDetail(tok, chosenId),
      );
      if (sessionRef.current?.uid !== currentSession.uid) {
        return null;
      }
      setActiveLeagueId(chosenId);
      writeLastLeague(currentSession.uid, chosenId);
      setLiveDetail(detail);
      const mySyncTimeZone =
        detail.league.memberPreferences?.[currentSession.uid]?.timeZone ?? detail.league.timezone;
      const wk =
        targetWeek ??
        Math.max(1, Math.min(detail.league.totalWeeks, detail.currentWeekNumber || 1));
      setSelectedWeek(wk);

      const openWk = detail.weeks.find(
        (w) => Date.now() < Date.parse(w.allyPickLockUtc),
      )?.weekNumber;

      const [matchups, standings, openMatchups] = await runWithFreshToken(
        currentSession,
        async (tok) =>
          Promise.all([
            fetchWeekMatchups(tok, chosenId, wk),
            fetchStandings(tok, chosenId, provisionalFlag),
            openWk !== undefined && openWk !== wk
              ? fetchWeekMatchups(tok, chosenId, openWk)
              : Promise.resolve(null),
            loadPersonalMetricsWindow(tok, mySyncTimeZone),
            loadLeagueChat(tok, chosenId),
          ]),
      );
      if (sessionRef.current?.uid !== currentSession.uid) {
        return null;
      }
      setLiveMatchups(matchups);
      setLiveStandings(standings);
      recordMatchupPick(chosenId, wk, currentSession.uid, matchups);
      if (openMatchups && openWk !== undefined) {
        recordMatchupPick(chosenId, openWk, currentSession.uid, openMatchups);
      }

      if (detail.league.commissionerUid === currentSession.uid) {
        const inv = await runWithFreshToken(currentSession, (tok) => listInvites(tok, chosenId));
        if (sessionRef.current?.uid !== currentSession.uid) {
          return null;
        }
        setLiveInvites(inv.invites);
      } else {
        setLiveInvites([]);
      }
      return leaguesRes.leagues;
    },
    [recordMatchupPick, loadPersonalMetricsWindow, loadLeagueChat],
  );

  const sessionUid = session?.uid ?? null;
  useEffect(() => {
    nativeSyncEpochRef.current += 1;
    nativeSyncInFlightRef.current = false;
    if (!sessionUid || !sessionRef.current) {
      setNativeWatchState((prev) => ({
        ...prev,
        connected: false,
        lastSyncedAt: null,
        permissionDenied: false,
        syncing: false,
      }));
      setActiveLeagueId("lg_demo");
      setSelectedWeek(3);
      setDemoOptIn(false);
      setWorkspaceLoading(false);
      setWorkspaceError(null);
      setSyncStatus(null);
      setLiveLeagues([]);
      setLiveDetail(null);
      setLiveMatchups(null);
      setLiveStandings(null);
      setLiveInvites([]);
      setLiveChatMessages([]);
      setChatLoading(false);
      setLiveAllyPicks({});
      setPersonalMetrics([]);
      setPersonalWorkouts([]);
      setMetricsRange(null);
      setFreshInviteCode(null);
      setAwaitingOnboardingContinue(false);
      setPullCheckResult({ lastPullNoData: false, lastPullError: null });
      prevVerifiedRef.current = null;
      coldLaunchSyncAttemptedRef.current = null;
      return;
    }
    setNativeWatchState((prev) => ({
      ...prev,
      connected: false,
      lastSyncedAt: null,
      permissionDenied: false,
      syncing: false,
    }));
    setPendingJoinTeamName((prev) =>
      prev.trim() ? prev : (sessionRef.current?.displayName ?? ""),
    );
    setFreshInviteCode(null);
    setAwaitingOnboardingContinue(false);
    setPullCheckResult({ lastPullNoData: false, lastPullError: null });
    prevVerifiedRef.current = null;
    coldLaunchSyncAttemptedRef.current = null;
    setWorkspaceError(null);
    setWorkspaceLoading(true);
    void refreshLiveWorkspace(sessionRef.current)
      .then((leagues) => {
        if (autoEnterLeagueHandledRef.current || leagues === null) {
          return;
        }
        autoEnterLeagueHandledRef.current = true;
        const landing = initialLandingRef.current;
        if (
          landing &&
          shouldAutoEnterLeague({
            ...landing,
            isDemoHost: isDemoHostRef.current,
            leagueCount: leagues.length,
          })
        ) {
          setActiveTab((prev) => (prev === "leagues" ? "matchup" : prev));
        }
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : "Failed to load leagues.";
        setWorkspaceError(msg);
        setBannerError(msg);
      })
      .finally(() => {
        setWorkspaceLoading(false);
      });
  }, [sessionUid, refreshLiveWorkspace]);

  // Account-wide profile (team name, time zone, day reset) is loaded alongside the workspace.
  useEffect(() => {
    setMyProfile(null);
    const currentSession = sessionRef.current;
    if (!sessionUid || !currentSession) {
      return;
    }
    let active = true;
    void runWithFreshToken(currentSession, (tok) => fetchMyProfile(tok))
      .then((res) => {
        if (active && sessionRef.current?.uid === sessionUid) {
          setMyProfile(res.profile);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [sessionUid]);

  const demoDetail = getDemoLeagueDetail(demoState);
  const effectiveDetail = isLiveAuthenticated && liveDetail ? liveDetail : demoDetail;
  const effectiveMatchups =
    isLiveAuthenticated && liveMatchups ? liveMatchups : getDemoMatchups(demoState, selectedWeek);
  const effectiveStandings =
    isLiveAuthenticated && liveStandings
      ? liveStandings
      : getDemoStandings(demoState, includeProvisional);
  const effectiveLeagues = isDemoHost
    ? session
      ? [...liveLeagues, demoDetail.league]
      : [demoDetail.league]
    : liveLeagues;
  const currentUserId = isDemoHost
    ? isLiveAuthenticated && session
      ? session.uid
      : DEMO_USER_ID
    : (session?.uid ?? "");

  const savedAllyPicksByWeek: Record<
    number,
    { targetUserId: string; metricCategory: MetricCategory }
  > = {};
  if (isLiveAuthenticated) {
    const prefix = `${activeLeagueId}:`;
    for (const [key, pickVal] of Object.entries(liveAllyPicks)) {
      if (key.startsWith(prefix)) {
        const wk = Number(key.slice(prefix.length));
        if (Number.isInteger(wk)) {
          savedAllyPicksByWeek[wk] = pickVal;
        }
      }
    }
  } else {
    for (const p of demoState.allyPicks) {
      if (p.pickerId === DEMO_USER_ID) {
        savedAllyPicksByWeek[p.weekNumber] = {
          targetUserId: p.targetUserId,
          metricCategory: p.metricCategory,
        };
      }
    }
  }

  function clearAlerts() {
    setBannerError(null);
    setAuthFallbackUrl(null);
    setBannerSuccess(null);
  }

  useEffect(() => {
    if (!session) {
      setWatchBannerDismissed(false);
      return;
    }
    try {
      const dismissed =
        typeof window !== "undefined" &&
        window.localStorage.getItem(`ff_watch_banner_dismissed:${session.uid}`) === "1";
      setWatchBannerDismissed(dismissed);
    } catch {
      setWatchBannerDismissed(false);
    }
  }, [session]);

  useEffect(() => {
    if (!sessionUid) {
      setSelectedWatchBrandState(getNativePlatform() === "android" ? "pixel_watch" : "apple_watch");
      return;
    }
    let active = true;
    void (async () => {
      const savedBrand = await getSelectedWatchBrand(sessionUid);
      const currentUid = sessionRef.current?.uid ?? null;
      if (!active || currentUid !== sessionUid) return;
      if (savedBrand) {
        setSelectedWatchBrandState(savedBrand);
      } else {
        setSelectedWatchBrandState(
          getNativePlatform() === "android" ? "pixel_watch" : "apple_watch",
        );
      }
    })();
    return () => {
      active = false;
    };
  }, [sessionUid]);

  function handleSelectWatchBrand(brand: WatchBrandId) {
    setSelectedWatchBrandState(brand);
    setPullCheckResult({ lastPullNoData: false, lastPullError: null });
    void setSelectedWatchBrand(brand, session?.uid);
  }

  useEffect(() => {
    if (syncStatus === null) return;
    const prev = prevVerifiedRef.current;
    prevVerifiedRef.current = syncStatus.verified;
    if (prev === false && syncStatus.verified === true) {
      setAwaitingOnboardingContinue(true);
    }
  }, [syncStatus]);

  useEffect(() => {
    if (!isNativeApp()) return;
    let active = true;
    void (async () => {
      const [connected, lastSyncedAt, availability] = await Promise.all([
        sessionUid ? getNativeWatchConnected(sessionUid) : Promise.resolve(false),
        sessionUid ? getLastNativeSyncAt(sessionUid) : Promise.resolve(null),
        checkNativeHealthAvailability(),
      ]);
      const currentUid = sessionRef.current?.uid ?? null;
      if (!active || currentUid !== sessionUid) return;
      setNativeWatchState((prev) => ({
        ...prev,
        connected,
        lastSyncedAt,
        availabilityReason: availability.available ? null : (availability.reason ?? null),
      }));
    })();
    return () => {
      active = false;
    };
  }, [sessionUid]);

  useEffect(() => {
    if (!isNativeApp() || !session || !nativeWatchState.connected) return;
    let removed = false;

    const runAutoDailySync = () => {
      if (removed || !sessionRef.current || nativeSyncInFlightRef.current) return;
      const activeSession = sessionRef.current;
      const originalUid = activeSession.uid;
      const epoch = nativeSyncEpochRef.current;
      const isStale = () =>
        removed || nativeSyncEpochRef.current !== epoch || sessionRef.current?.uid !== originalUid;
      const browserTz =
        typeof Intl !== "undefined"
          ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
          : "America/Los_Angeles";
      const liveLeague =
        isLiveAuthenticated && liveDetail && !liveDetail.league.isDemo ? liveDetail.league : null;
      const myPrefs = liveLeague?.memberPreferences?.[originalUid];
      const tz = myPrefs?.timeZone ?? liveLeague?.timezone ?? browserTz;

      nativeSyncInFlightRef.current = true;
      void syncNativeWatchHealth({
        getFirebaseIdToken: () => activeSession.getToken(),
        userId: originalUid,
        timeZone: tz,
        dayResetHour: myPrefs?.dayResetHour,
        force: false,
        isStale,
      })
        .then(async (res) => {
          if (isStale() || res.skipReason === "cancelled") return;
          if (res.syncedAt) {
            setNativeWatchState((prev) => ({ ...prev, lastSyncedAt: res.syncedAt }));
          }
          if (!res.skipped) {
            if (isLiveAuthenticated) {
              await refreshLiveWorkspace(
                activeSession,
                activeLeagueId,
                selectedWeek,
                includeProvisionalRef.current,
              );
            } else {
              const nextSync = await runWithFreshToken(activeSession, async (tok) => {
                const status = await fetchMySyncStatus(tok);
                await loadPersonalMetricsWindow(tok, tz, isStale);
                return status;
              });
              if (isStale()) return;
              setSyncStatus(nextSync);
            }
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (nativeSyncEpochRef.current === epoch) {
            nativeSyncInFlightRef.current = false;
          }
        });
    };

    if (coldLaunchSyncAttemptedRef.current !== session.uid) {
      coldLaunchSyncAttemptedRef.current = session.uid;
      runAutoDailySync();
    }

    const handlePromise = CapApp.addListener("appStateChange", ({ isActive }) => {
      if (!isActive) return;
      runAutoDailySync();
    });
    return () => {
      removed = true;
      void handlePromise.then((h) => h.remove()).catch(() => undefined);
    };
  }, [
    session,
    nativeWatchState.connected,
    isLiveAuthenticated,
    activeLeagueId,
    selectedWeek,
    liveDetail,
    refreshLiveWorkspace,
    loadPersonalMetricsWindow,
  ]);

  useEffect(() => {
    if (!isNative) return;
    let active = true;

    const ingestIncomingUrl = (rawUrl: string) => {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== "https:" && parsed.protocol !== "fantasyfitness:") {
          return;
        }
        const joinCode = extractJoinCodeFromSearch(parsed.search);
        if (joinCode && joinCode.length <= 128 && !/\s/.test(joinCode)) {
          persistPendingJoinCode(joinCode);
          setPendingJoinCode(joinCode);
        }
        const targetTab = extractTabFromSearch(parsed.search);
        if (targetTab) {
          setActiveTab(targetTab);
        }
      } catch {
        // Ignore malformed deep-link URLs.
      }
    };

    void CapApp.getLaunchUrl()
      .then((res) => {
        if (active && res?.url) {
          ingestIncomingUrl(res.url);
        }
      })
      .catch(() => undefined);

    const handlePromise = CapApp.addListener("appUrlOpen", ({ url }) => {
      if (active && url) {
        ingestIncomingUrl(url);
      }
    });
    return () => {
      active = false;
      void handlePromise.then((h) => h.remove()).catch(() => undefined);
    };
  }, [isNative]);

  function handleDismissWatchBanner() {
    setWatchBannerDismissed(true);
    if (!session) return;
    try {
      window.localStorage.setItem(`ff_watch_banner_dismissed:${session.uid}`, "1");
    } catch {
      // Ignore storage quota/privacy failures
    }
  }

  async function handleSignIn() {
    clearAlerts();
    if (!serverConfig?.authEnabled || !serverConfig.firebase) {
      setBannerError("Sign-in is temporarily unavailable. Please try again in a moment.");
      return;
    }
    setBusy(true);
    try {
      const nextSession = await signInWithGoogle(serverConfig.firebase);
      if (nextSession) {
        setSession(nextSession);
        setBannerSuccess(`Signed in as ${nextSession.displayName}.`);
      }
    } catch (err) {
      const formatted = formatAuthErrorWithFallback(err);
      setBannerError(formatted.message);
      setAuthFallbackUrl(formatted.standaloneUrl);
    } finally {
      setBusy(false);
    }
  }

  async function handleSignInApple() {
    clearAlerts();
    if (!serverConfig?.authEnabled || !serverConfig.firebase) {
      setBannerError("Sign-in is temporarily unavailable. Please try again in a moment.");
      return;
    }
    setBusy(true);
    try {
      const nextSession = await signInWithApple(serverConfig.firebase);
      if (nextSession) {
        setSession(nextSession);
        setBannerSuccess(`Signed in as ${nextSession.displayName}.`);
      }
    } catch (err) {
      const formatted = formatAuthErrorWithFallback(err);
      setBannerError(formatted.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleMockWatchSync(): Promise<void> {
    if (!session) {
      void handleSignIn();
      return;
    }
    const activeSession = session;
    clearAlerts();
    setBusy(true);
    try {
      const tz =
        typeof Intl !== "undefined"
          ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
          : "America/Los_Angeles";
      const nextSync = await runWithFreshToken(activeSession, async (tok) => {
        await postMockWatchSync(tok, { timeZone: tz });
        const status = await fetchMySyncStatus(tok);
        await loadPersonalMetricsWindow(tok, tz, () => false);
        return status;
      });
      setSyncStatus(nextSync);
      if (isLiveAuthenticated) {
        await refreshLiveWorkspace(
          activeSession,
          activeLeagueId,
          selectedWeek,
          includeProvisionalRef.current,
        );
      }
      setBannerSuccess("Sample watch data loaded (testing only).");
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Could not load sample watch data.");
    } finally {
      setBusy(false);
    }
  }

  const mockWatchHandlerRef = useRef(handleMockWatchSync);
  mockWatchHandlerRef.current = handleMockWatchSync;
  const mockWatchEnabled = Boolean(serverConfig?.features.mockWatch) && Boolean(session);
  useEffect(() => {
    if (!mockWatchEnabled) {
      setMockWatchHandler(null);
      return;
    }
    setMockWatchHandler(() => mockWatchHandlerRef.current());
    return () => setMockWatchHandler(null);
  }, [mockWatchEnabled]);

  async function handlePreviewWatchSync(): Promise<void> {
    await handleMockWatchSync();
    setNativeWatchState((prev) => ({
      ...prev,
      connected: true,
      permissionDenied: false,
      availabilityReason: null,
      syncing: false,
      lastSyncedAt: new Date().toISOString(),
    }));
  }

  async function handleConnectNativeWatch(): Promise<void> {
    if (!session) {
      void handleSignIn();
      return;
    }
    if (isMockWatchPreview) {
      await handlePreviewWatchSync();
      return;
    }
    if (nativeSyncInFlightRef.current) return;
    const activeSession = session;
    const originalUid = activeSession.uid;
    const epoch = nativeSyncEpochRef.current;
    const isStale = () =>
      nativeSyncEpochRef.current !== epoch || sessionRef.current?.uid !== originalUid;
    clearAlerts();
    nativeSyncInFlightRef.current = true;
    setNativeWatchState((prev) => ({ ...prev, syncing: true, permissionDenied: false }));
    try {
      const availability = await checkNativeHealthAvailability();
      if (isStale()) return;
      if (!availability.available) {
        setNativeWatchState((prev) => ({
          ...prev,
          availabilityReason: availability.reason ?? "Watch sync is unavailable on this device.",
        }));
        setBannerError(
          availability.reason ??
            "Watch sync is unavailable on this device. Install Health Connect or update your OS.",
        );
        return;
      }
      const perm = await requestNativeHealthPermissions();
      if (isStale()) return;
      if (!perm.granted) {
        setNativeWatchState((prev) => ({ ...prev, permissionDenied: true }));
        return;
      }
      const browserTz =
        typeof Intl !== "undefined"
          ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
          : "America/Los_Angeles";
      const liveLeague =
        isLiveAuthenticated && liveDetail && !liveDetail.league.isDemo ? liveDetail.league : null;
      const myPrefs = liveLeague?.memberPreferences?.[originalUid];
      const tz = myPrefs?.timeZone ?? liveLeague?.timezone ?? browserTz;
      const result = await syncNativeWatchHealth({
        getFirebaseIdToken: () => activeSession.getToken(),
        userId: originalUid,
        timeZone: tz,
        dayResetHour: myPrefs?.dayResetHour,
        force: true,
        isStale,
      });
      if (isStale() || result.skipReason === "cancelled") return;
      const gotData = !result.skipped && (result.daysSynced > 0 || result.workoutsSynced > 0);
      setNativeWatchState((prev) => ({
        ...prev,
        connected: result.skipReason === "no_data" ? prev.connected : true,
        permissionDenied: false,
        lastSyncedAt: result.syncedAt ?? prev.lastSyncedAt,
      }));
      setPullCheckResult({
        lastPullNoData: result.skipReason === "no_data",
        lastPullError: null,
      });
      if (isLiveAuthenticated) {
        await refreshLiveWorkspace(
          activeSession,
          activeLeagueId,
          selectedWeek,
          includeProvisionalRef.current,
        );
      } else {
        const nextSync = await runWithFreshToken(activeSession, async (tok) => {
          const status = await fetchMySyncStatus(tok);
          await loadPersonalMetricsWindow(tok, tz, isStale);
          return status;
        });
        if (isStale()) return;
        setSyncStatus(nextSync);
      }
      if (isStale()) return;
      if (result.skipReason === "no_data") {
        setBannerError("0 watch records found in the last 7 days. Check the tips below.");
      } else {
        setBannerSuccess(
          gotData
            ? `Watch connected! Synced ${result.daysSynced} day(s) and ${result.workoutsSynced} workout(s).`
            : "Watch connected! Daily totals will sync automatically once a day.",
        );
      }
    } catch (err) {
      if (!isStale()) {
        const msg = err instanceof Error ? err.message : "Could not connect watch sync.";
        setPullCheckResult({ lastPullNoData: false, lastPullError: msg });
        setBannerError(msg);
      }
    } finally {
      if (nativeSyncEpochRef.current === epoch) {
        nativeSyncInFlightRef.current = false;
        setNativeWatchState((prev) => ({ ...prev, syncing: false }));
      }
    }
  }

  async function handleSyncNativeWatch(): Promise<void> {
    if (!session || nativeSyncInFlightRef.current) return;
    if (isMockWatchPreview) {
      await handlePreviewWatchSync();
      return;
    }
    const activeSession = session;
    const originalUid = activeSession.uid;
    const epoch = nativeSyncEpochRef.current;
    const isStale = () =>
      nativeSyncEpochRef.current !== epoch || sessionRef.current?.uid !== originalUid;
    clearAlerts();
    nativeSyncInFlightRef.current = true;
    setNativeWatchState((prev) => ({ ...prev, syncing: true, permissionDenied: false }));
    try {
      const browserTz =
        typeof Intl !== "undefined"
          ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
          : "America/Los_Angeles";
      const liveLeague =
        isLiveAuthenticated && liveDetail && !liveDetail.league.isDemo ? liveDetail.league : null;
      const myPrefs = liveLeague?.memberPreferences?.[originalUid];
      const tz = myPrefs?.timeZone ?? liveLeague?.timezone ?? browserTz;
      const result = await syncNativeWatchHealth({
        getFirebaseIdToken: () => activeSession.getToken(),
        userId: originalUid,
        timeZone: tz,
        dayResetHour: myPrefs?.dayResetHour,
        force: true,
        isStale,
      });
      if (isStale() || result.skipReason === "cancelled") return;
      setNativeWatchState((prev) => ({
        ...prev,
        connected: result.skipReason === "no_data" ? prev.connected : true,
        lastSyncedAt: result.syncedAt ?? prev.lastSyncedAt,
      }));
      setPullCheckResult({
        lastPullNoData: result.skipReason === "no_data",
        lastPullError: null,
      });
      if (isLiveAuthenticated) {
        await refreshLiveWorkspace(
          activeSession,
          activeLeagueId,
          selectedWeek,
          includeProvisionalRef.current,
        );
      } else {
        const nextSync = await runWithFreshToken(activeSession, async (tok) => {
          const status = await fetchMySyncStatus(tok);
          await loadPersonalMetricsWindow(tok, tz, isStale);
          return status;
        });
        if (isStale()) return;
        setSyncStatus(nextSync);
      }
      if (isStale()) return;
      if (result.skipReason === "no_data") {
        setBannerError("0 watch records found in the last 7 days. Check the tips below.");
      } else {
        setBannerSuccess(
          result.daysSynced > 0 || result.workoutsSynced > 0
            ? `Synced ${result.daysSynced} day(s) and ${result.workoutsSynced} workout(s) from your watch.`
            : "Your watch stats are already up to date.",
        );
      }
    } catch (err) {
      if (!isStale()) {
        const msg = err instanceof Error ? err.message : "Could not sync watch data.";
        setPullCheckResult({ lastPullNoData: false, lastPullError: msg });
        setBannerError(msg);
      }
    } finally {
      if (nativeSyncEpochRef.current === epoch) {
        nativeSyncInFlightRef.current = false;
        setNativeWatchState((prev) => ({ ...prev, syncing: false }));
      }
    }
  }

  async function handleDisconnectNativeWatch(): Promise<void> {
    clearAlerts();
    nativeSyncEpochRef.current += 1;
    nativeSyncInFlightRef.current = false;
    const disconnectEpoch = nativeSyncEpochRef.current;
    const activeSession = session;
    const originalUid = activeSession?.uid ?? null;
    setNativeWatchState((prev) => ({ ...prev, syncing: true }));
    let revokeFailureMessage: string | null = null;
    try {
      if (activeSession) {
        const label = getNativeDeviceSyncLabel(getNativePlatform());
        try {
          const { tokens } = await runWithFreshToken(activeSession, listSyncTokens);
          const matchingTokens = tokens.filter((t) => !t.revokedAt && t.label === label);
          for (const matching of matchingTokens) {
            await runWithFreshToken(activeSession, (tok) => revokeSyncToken(tok, matching.tokenId));
          }
        } catch (err) {
          revokeFailureMessage =
            err instanceof Error ? err.message : "Could not revoke the server sync code right now.";
        }
      }
      await clearAllNativeWatchPrefs();
      if (sessionRef.current?.uid !== (originalUid ?? undefined) && originalUid !== null) {
        return;
      }
      setNativeWatchState((prev) => ({
        ...prev,
        connected: false,
        lastSyncedAt: null,
        permissionDenied: false,
      }));
      setSelectedWatchBrandState(getNativePlatform() === "android" ? "pixel_watch" : "apple_watch");
      if (activeSession && sessionRef.current?.uid === originalUid) {
        if (isLiveAuthenticated) {
          await refreshLiveWorkspace(
            activeSession,
            activeLeagueId,
            selectedWeek,
            includeProvisionalRef.current,
          );
        } else {
          const nextSync = await runWithFreshToken(activeSession, fetchMySyncStatus);
          if (sessionRef.current?.uid === originalUid) {
            setSyncStatus(nextSync);
          }
        }
      }
      setPullCheckResult({ lastPullNoData: false, lastPullError: null });
      if (revokeFailureMessage) {
        setBannerError(
          `Disconnected on this device, but could not revoke the server sync token (${revokeFailureMessage}).`,
        );
      } else {
        setBannerSuccess("Disconnected watch sync on this device.");
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Could not disconnect watch sync.");
    } finally {
      if (nativeSyncEpochRef.current === disconnectEpoch) {
        setNativeWatchState((prev) => ({ ...prev, syncing: false }));
      }
    }
  }

  async function handleOpenNativeHealthSettings(): Promise<void> {
    await openNativeHealthSettings().catch(() => undefined);
  }

  async function handleSignOut() {
    clearAlerts();
    nativeSyncEpochRef.current += 1;
    nativeSyncInFlightRef.current = false;
    try {
      if (serverConfig?.firebase) {
        await signOutGoogle(serverConfig.firebase);
      }
    } catch {
      // Clear local session even if remote revoke/sign-out fails cleanly.
    } finally {
      await clearAllNativeWatchPrefs().catch(() => undefined);
      setNativeWatchState((prev) => ({
        ...prev,
        connected: false,
        lastSyncedAt: null,
        permissionDenied: false,
        syncing: false,
      }));
      setSession(null);
      setDemoOptIn(false);
      setSyncStatus(null);
      setBlockedUsers([]);
      setWorkspaceError(null);
      setActiveLeagueId("lg_demo");
      setSelectedWeek(3);
      setActiveTab(isDemoHost ? "matchup" : "leagues");
      setLiveAllyPicks({});
      setFreshInviteCode(null);
      setAwaitingOnboardingContinue(false);
      setPullCheckResult({ lastPullNoData: false, lastPullError: null });
      prevVerifiedRef.current = null;
      coldLaunchSyncAttemptedRef.current = null;
      autoEnterLeagueHandledRef.current = false;
      setPendingJoinTeamName("");
      setLaunchpadJoinCode("");
      dismissPendingInvite();
      setBannerSuccess(
        isDemoHost ? "Signed out. Switched back to Interactive Demo Mode." : "Signed out.",
      );
    }
  }

  async function handleSelectWeek(nextWeek: number) {
    setSelectedWeek(nextWeek);
    clearAlerts();
    if (isLiveAuthenticated && session) {
      setBusy(true);
      try {
        const token = await session.getToken();
        const m = await fetchWeekMatchups(token, activeLeagueId, nextWeek);
        setLiveMatchups(m);
        recordMatchupPick(activeLeagueId, nextWeek, session.uid, m);
      } catch (err) {
        setBannerError(err instanceof Error ? err.message : "Unable to load week matchups.");
      } finally {
        setBusy(false);
      }
    }
  }

  const handleLoadWeekPicks = useCallback(
    (weekNumber: number) => {
      const activeSession = sessionRef.current;
      if (!activeSession || activeLeagueId === "lg_demo") {
        return;
      }
      void activeSession
        .getToken()
        .then((token) => fetchWeekMatchups(token, activeLeagueId, weekNumber))
        .then((res) => {
          recordMatchupPick(activeLeagueId, weekNumber, activeSession.uid, res);
        })
        .catch(() => undefined);
    },
    [activeLeagueId, recordMatchupPick],
  );

  async function handleToggleProvisional(next: boolean) {
    setIncludeProvisional(next);
    if (isLiveAuthenticated && session) {
      setBusy(true);
      try {
        const token = await session.getToken();
        const st = await fetchStandings(token, activeLeagueId, next);
        setLiveStandings(st);
      } catch (err) {
        setBannerError(err instanceof Error ? err.message : "Unable to refresh standings.");
      } finally {
        setBusy(false);
      }
    }
  }

  async function handleSaveAllyPick(
    weekNumber: number,
    targetUserId: string,
    metricCategory: MetricCategory,
  ) {
    clearAlerts();
    setBusy(true);
    try {
      if (isLiveAuthenticated && session) {
        const token = await session.getToken();
        await saveAllyPick(token, activeLeagueId, weekNumber, { targetUserId, metricCategory });
        const key = `${activeLeagueId}:${weekNumber}`;
        setLiveAllyPicks((prev) => ({
          ...prev,
          [key]: { targetUserId, metricCategory },
        }));
        await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
      } else {
        const { nextState } = saveDemoAllyPick(demoState, weekNumber, targetUserId, metricCategory);
        setDemoState(nextState);
      }
      setBannerSuccess(
        `Saved Week ${weekNumber} Ally Flex pick (${CATEGORY_DISPLAY_NAMES[metricCategory]}).`,
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Could not save Ally Flex pick.");
    } finally {
      setBusy(false);
    }
  }

  async function handleTriggerIrPass(weekNumber: number): Promise<boolean> {
    clearAlerts();
    setBusy(true);
    try {
      if (isLiveAuthenticated && session) {
        const token = await session.getToken();
        await triggerIrPass(token, activeLeagueId, weekNumber);
        await refreshLiveWorkspace(session, activeLeagueId, weekNumber, includeProvisional);
      } else {
        setDemoState(applyDemoIrPass(demoState, weekNumber));
      }
      setBannerSuccess(`Applied IR Pass (70% trailing average floor) to Week ${weekNumber}.`);
      return true;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Unable to apply IR Pass.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleSelectLeague(leagueId: string) {
    clearAlerts();
    setFreshInviteCode(null);
    if (leagueId === "lg_demo" || !session) {
      setActiveLeagueId(leagueId);
      setDemoOptIn(leagueId === "lg_demo" && session !== null);
      setSelectedWeek(3);
      return;
    }
    setDemoOptIn(false);
    setBusy(true);
    try {
      await refreshLiveWorkspace(session, leagueId, undefined, includeProvisionalRef.current);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to switch league.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateLeague(payload: {
    name: string;
    timezone: string;
    seasonStartDate?: string | undefined;
    totalWeeks: number;
    regularSeasonWeeks: number;
    statCorrectionHours: number;
    irPassesPerSeason: number;
    useLeagueMedian: boolean;
    scoringPreset?: ScoringPresetId | undefined;
    maxMembers?: number | undefined;
    consolationBracketName?: string | undefined;
    autoRolloverAllyFlex?: boolean | undefined;
  }): Promise<boolean> {
    if (!session) {
      void handleSignIn();
      return false;
    }
    clearAlerts();
    setBusy(true);
    try {
      const created = await runWithFreshToken(session, (tok) => createPrivateLeague(tok, payload));
      setDemoOptIn(false);
      await refreshLiveWorkspace(session, created.league.leagueId, 1, includeProvisional);
      setActiveTab("matchup");
      setBannerSuccess(`Created private league "${created.league.name}".`);
      return true;
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "SYNC_VERIFICATION_REQUIRED") {
        void runWithFreshToken(session, fetchMySyncStatus)
          .then((next) => setSyncStatus(next))
          .catch(() => undefined);
      }
      setBannerError(err instanceof Error ? err.message : "Failed to create league.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function dismissPendingInvite() {
    setPendingJoinCode(null);
    setInvitePreview(null);
    try {
      window.sessionStorage.removeItem(PENDING_JOIN_STORAGE_KEY);
    } catch {
      // Ignore storage errors in restricted browsing modes.
    }
    try {
      window.localStorage.removeItem(PENDING_JOIN_STORAGE_KEY);
    } catch {
      // Ignore storage errors in restricted browsing modes.
    }
    if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        if (url.searchParams.has("join")) {
          url.searchParams.delete("join");
          window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
        }
      } catch {
        // Ignore history errors.
      }
    }
  }

  async function handleJoinByCode(
    inviteCode: string,
    customDisplayName?: string,
  ): Promise<boolean> {
    if (!session) {
      void handleSignIn();
      return false;
    }
    clearAlerts();
    setBusy(true);
    try {
      const fallbackName = session.displayName !== "Manager" ? session.displayName : undefined;
      const resolvedDisplayName = customDisplayName?.trim() || fallbackName;
      const joined = await runWithFreshToken(session, (tok) =>
        joinPrivateLeague(tok, inviteCode, resolvedDisplayName),
      );
      setDemoOptIn(false);
      if (pendingJoinCode && pendingJoinCode === inviteCode.trim()) {
        dismissPendingInvite();
      }
      await refreshLiveWorkspace(session, joined.league.leagueId, undefined, includeProvisional);
      setActiveTab("matchup");
      setBannerSuccess(`Joined "${joined.league.name}".`);
      return true;
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "SYNC_VERIFICATION_REQUIRED") {
        void runWithFreshToken(session, fetchMySyncStatus)
          .then((next) => setSyncStatus(next))
          .catch(() => undefined);
      }
      setBannerError(err instanceof Error ? err.message : "Invite code invalid or expired.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleJoinFromPreview() {
    if (!pendingJoinCode) {
      return;
    }
    await handleJoinByCode(pendingJoinCode, pendingJoinTeamName);
  }

  async function handleUpdateMyTeamName(displayName: string): Promise<boolean> {
    if (!session || !isLiveAuthenticated) {
      return false;
    }
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      await updateMyTeamName(token, activeLeagueId, displayName);
      await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
      setBannerSuccess(`Updated team display name to "${displayName}".`);
      return true;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to update team name.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveProfile(patch: UserProfilePatch): Promise<ProfileSaveResult> {
    if (!session) {
      return { ok: false, lockedLeagueNames: [] };
    }
    clearAlerts();
    setBusy(true);
    try {
      const res = await runWithFreshToken(session, (tok) => updateMyProfile(tok, patch));
      setMyProfile(res.profile);
      if (isLiveAuthenticated || liveLeagues.length > 0) {
        await refreshLiveWorkspace(
          session,
          activeLeagueId !== "lg_demo" ? activeLeagueId : undefined,
          selectedWeek,
          includeProvisional,
        );
      }
      const lockedLeagueNames = res.lockedLeagueIds.map(
        (id) => liveLeagues.find((lg) => lg.leagueId === id)?.name ?? id,
      );
      setBannerSuccess(
        res.leaguesUpdated > 0
          ? `Saved your profile across ${res.leaguesUpdated} ${res.leaguesUpdated === 1 ? "league" : "leagues"}.`
          : "Saved your profile.",
      );
      return { ok: true, lockedLeagueNames };
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to save your profile.");
      return { ok: false, lockedLeagueNames: [] };
    } finally {
      setBusy(false);
    }
  }

  async function handleDropMember(targetUid: string, reason?: string): Promise<boolean> {
    if (!session || !isLiveAuthenticated) {
      return false;
    }
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      const res = await dropLeagueMember(
        token,
        activeLeagueId,
        targetUid,
        reason ? { reason } : {},
      );
      await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
      setBannerSuccess(
        res.preSeasonRemoved
          ? "Removed manager cleanly from pre-season roster."
          : `Dropped manager from Week ${res.fromWeekNumber} forward; open matchups converted to League Median.`,
      );
      return true;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to drop manager.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateLeagueSettings(
    payload: UpdateLeagueSettingsPayload,
  ): Promise<boolean> {
    if (!session || !isLiveAuthenticated) {
      return false;
    }
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      await updateLeagueSettings(token, activeLeagueId, payload);
      await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
      setBannerSuccess("Saved league settings.");
      return true;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to update league settings.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleLockSchedule() {
    if (!session || !isLiveAuthenticated) {
      return;
    }
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      await lockLeagueSchedule(token, activeLeagueId);
      await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
      setBannerSuccess("Season schedule locked. Matchups are now official.");
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Could not lock schedule.");
    } finally {
      setBusy(false);
    }
  }

  async function handleMintAndCopyInvite(): Promise<string | null> {
    if (!session || !isLiveAuthenticated) {
      return null;
    }
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      const minted = await mintInvite(token, activeLeagueId, { maxUses: 12, expiresInHours: 168 });
      setFreshInviteCode(minted.inviteCode);
      const shareUrl = buildJoinShareUrl(getPublicAppOrigin(), minted.inviteCode);
      try {
        await navigator.clipboard?.writeText(shareUrl);
      } catch {
        // Clipboard permission unavailable; user still sees invite code in panel.
      }
      await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
      setBannerSuccess("Invite link ready and copied for your league.");
      return shareUrl;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to mint invite link.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function handleLeaveLeague(): Promise<boolean> {
    if (!session || !isLiveAuthenticated) {
      return false;
    }
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      await leaveLeague(token, activeLeagueId);
      setFreshInviteCode(null);
      setDemoOptIn(false);
      clearLastLeague(session.uid);
      const remaining = await refreshLiveWorkspace(
        session,
        undefined,
        undefined,
        includeProvisional,
      );
      setActiveTab((remaining?.length ?? 0) > 0 ? "matchup" : "leagues");
      setBannerSuccess("Left league.");
      return true;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Unable to leave league.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteLeague(): Promise<boolean> {
    if (!session || !isLiveAuthenticated) {
      return false;
    }
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      await deleteLeague(token, activeLeagueId);
      setFreshInviteCode(null);
      setDemoOptIn(false);
      clearLastLeague(session.uid);
      const remaining = await refreshLiveWorkspace(
        session,
        undefined,
        undefined,
        includeProvisional,
      );
      setActiveTab((remaining?.length ?? 0) > 0 ? "matchup" : "leagues");
      setBannerSuccess("Deleted league permanently.");
      return true;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Unable to delete league.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleMintInvite(maxUses: number, expiresInHours: number) {
    if (!session || !isLiveAuthenticated) return;
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      const minted = await mintInvite(token, activeLeagueId, { maxUses, expiresInHours });
      setFreshInviteCode(minted.inviteCode);
      await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
      setBannerSuccess("Minted new private invite code.");
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to mint invite.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeInvite(inviteId: string) {
    if (!session || !isLiveAuthenticated) return;
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      await revokeInvite(token, activeLeagueId, inviteId);
      await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
      setBannerSuccess("Revoked invite link.");
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to revoke invite.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishRuleset(
    effectiveFromWeek: number,
    patch: Partial<ScoringRuleset>,
    presetId?: ScoringPresetId | undefined,
  ) {
    clearAlerts();
    setBusy(true);
    try {
      if (isLiveAuthenticated && session) {
        const token = await session.getToken();
        await publishNextRuleset(token, activeLeagueId, {
          effectiveFromWeek,
          ruleset: patch,
          ...(presetId ? { presetId } : {}),
        });
        await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
      } else {
        setDemoState(publishDemoRuleset(demoState, effectiveFromWeek, patch, presetId));
      }
      setBannerSuccess(`Published scoring ruleset starting Week ${effectiveFromWeek}.`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Could not publish ruleset.");
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadIrPreview(weekNumber: number): Promise<IrPreviewResponse> {
    if (isLiveAuthenticated && session) {
      const token = await session.getToken();
      return fetchIrPreview(token, activeLeagueId, weekNumber);
    }
    return getDemoIrPreview(demoState, weekNumber);
  }

  function handleRefreshChat() {
    if (!isLiveAuthenticated || !session) {
      return;
    }
    void session
      .getToken()
      .then((token) => loadLeagueChat(token, activeLeagueId))
      .catch(() => undefined);
  }

  async function handlePostChatMessage(body: string, weekNumber?: number): Promise<boolean> {
    clearAlerts();
    setBusy(true);
    try {
      if (isLiveAuthenticated && session) {
        const token = await session.getToken();
        const res = await postLeagueMessage(token, activeLeagueId, {
          body,
          ...(weekNumber !== undefined ? { weekNumber } : {}),
        });
        setLiveChatMessages((prev) => [
          res.message,
          ...prev.filter((m) => m.messageId !== res.message.messageId),
        ]);
      } else {
        setDemoState(postDemoMessage(demoState, body, weekNumber));
      }
      return true;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Could not post Locker Room message.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleChatReaction(
    messageId: string,
    emoji: AllowedMessageReaction,
  ): Promise<void> {
    clearAlerts();
    setBusy(true);
    try {
      if (isLiveAuthenticated && session) {
        const token = await session.getToken();
        const res = await toggleLeagueMessageReaction(token, activeLeagueId, messageId, emoji);
        setLiveChatMessages((prev) =>
          prev.map((m) => (m.messageId === messageId ? res.message : m)),
        );
      } else {
        setDemoState(toggleDemoMessageReaction(demoState, messageId, emoji));
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Could not update reaction.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteChatMessage(messageId: string): Promise<void> {
    clearAlerts();
    setBusy(true);
    try {
      if (isLiveAuthenticated && session) {
        const token = await session.getToken();
        await deleteLeagueMessage(token, activeLeagueId, messageId);
        setLiveChatMessages((prev) => prev.filter((m) => m.messageId !== messageId));
      } else {
        setDemoState(deleteDemoMessage(demoState, messageId));
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Could not delete message.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReportChatMessage(messageId: string): Promise<boolean> {
    clearAlerts();
    setBusy(true);
    try {
      if (isLiveAuthenticated && session) {
        const token = await session.getToken();
        await reportLeagueMessage(token, activeLeagueId, messageId);
        setLiveChatMessages((prev) => prev.filter((m) => m.messageId !== messageId));
      }
      setBannerSuccess("Message reported and hidden from your feed.");
      return true;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Could not report message.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleMuteChatAuthor(authorUid: string, authorName: string): Promise<void> {
    clearAlerts();
    setBusy(true);
    try {
      if (isLiveAuthenticated && session) {
        const token = await session.getToken();
        const res = await blockUser(token, authorUid, authorName);
        setBlockedUsers((prev) => [
          res.blockedUser,
          ...prev.filter((u) => u.blockedUid !== authorUid),
        ]);
        setLiveChatMessages((prev) => prev.filter((m) => m.authorUid !== authorUid));
      } else {
        setBlockedUsers((prev) => [
          { blockedUid: authorUid, displayName: authorName, blockedAt: new Date().toISOString() },
          ...prev.filter((u) => u.blockedUid !== authorUid),
        ]);
      }
      setBannerSuccess(`Muted ${authorName}. Manage muted managers in Settings.`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Could not mute manager.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUnmuteUser(blockedUid: string): Promise<void> {
    clearAlerts();
    setBusy(true);
    try {
      if (isLiveAuthenticated && session) {
        const token = await session.getToken();
        await unblockUser(token, blockedUid);
        await loadLeagueChat(token, activeLeagueId);
      }
      setBlockedUsers((prev) => prev.filter((u) => u.blockedUid !== blockedUid));
      setBannerSuccess("Manager unmuted.");
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Could not unmute manager.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAccount(): Promise<boolean> {
    if (!session) {
      setBannerError("Sign in on your account to delete it.");
      return false;
    }
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      await deleteMyAccount(token);
      clearLastLeague(session.uid);
      await clearAllNativeWatchPrefs().catch(() => undefined);
      setNativeWatchState((prev) => ({
        ...prev,
        connected: false,
        lastSyncedAt: null,
        permissionDenied: false,
        syncing: false,
      }));
      setBlockedUsers([]);
      setLiveLeagues([]);
      setLiveDetail(null);
      setLiveMatchups(null);
      setLiveStandings(null);
      setLiveInvites([]);
      setLiveAllyPicks({});
      setLiveChatMessages([]);
      setSyncStatus(null);
      setWorkspaceError(null);
      setActiveLeagueId("lg_demo");
      setSelectedWeek(3);
      if (serverConfig?.firebase) {
        await signOutGoogle(serverConfig.firebase).catch(() => undefined);
      }
      setSession(null);
      setBannerSuccess("Your account and all personal data have been permanently deleted.");
      return true;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Could not delete account.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckDataPull(): Promise<void> {
    if (!session) {
      return;
    }
    clearAlerts();
    setPullCheckResult({ lastPullNoData: false, lastPullError: null });

    const browserTz =
      typeof Intl !== "undefined"
        ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
        : "America/Los_Angeles";
    const liveLeague =
      isLiveAuthenticated && liveDetail && !liveDetail.league.isDemo ? liveDetail.league : null;
    const myPrefs = liveLeague?.memberPreferences?.[session.uid];
    const tz = myPrefs?.timeZone ?? liveLeague?.timezone ?? browserTz;

    if (isNativeApp()) {
      if (nativeSyncInFlightRef.current) return;
      const activeSession = session;
      const originalUid = activeSession.uid;
      const epoch = nativeSyncEpochRef.current;
      const isStale = () =>
        nativeSyncEpochRef.current !== epoch || sessionRef.current?.uid !== originalUid;
      nativeSyncInFlightRef.current = true;
      setNativeWatchState((prev) => ({ ...prev, syncing: true, permissionDenied: false }));
      setBusy(true);
      try {
        const availability = await checkNativeHealthAvailability();
        if (isStale()) return;
        if (!availability.available) {
          const reason = availability.reason ?? "Watch sync is unavailable on this device.";
          setNativeWatchState((prev) => ({ ...prev, availabilityReason: reason }));
          setPullCheckResult({ lastPullNoData: false, lastPullError: reason });
          setBannerError(reason);
          return;
        }
        const perm = await requestNativeHealthPermissions();
        if (isStale()) return;
        if (!perm.granted) {
          setNativeWatchState((prev) => ({ ...prev, permissionDenied: true }));
          return;
        }
        const result = await syncNativeWatchHealth({
          getFirebaseIdToken: () => activeSession.getToken(),
          userId: originalUid,
          timeZone: tz,
          dayResetHour: myPrefs?.dayResetHour,
          force: true,
          isStale,
        });
        if (isStale() || result.skipReason === "cancelled") return;
        setNativeWatchState((prev) => ({
          ...prev,
          connected: result.skipReason === "no_data" ? prev.connected : true,
          lastSyncedAt: result.syncedAt ?? prev.lastSyncedAt,
        }));
        const nextSync = await runWithFreshToken(activeSession, async (tok) => {
          const status = await fetchMySyncStatus(tok);
          await loadPersonalMetricsWindow(tok, tz, isStale);
          return status;
        });
        if (isStale()) return;
        setSyncStatus(nextSync);
        if (isLiveAuthenticated) {
          await refreshLiveWorkspace(
            activeSession,
            activeLeagueId,
            selectedWeek,
            includeProvisionalRef.current,
          );
          if (isStale()) return;
        }
        const noData = result.skipReason === "no_data" && !nextSync.verified;
        setPullCheckResult({ lastPullNoData: noData, lastPullError: null });
        if (noData) {
          setBannerError("0 watch records found in the last 7 days. Check the tips below.");
        } else if (nextSync.verified) {
          setBannerSuccess("Data pull verified! Your watch totals are up to date.");
        }
      } catch (err) {
        if (!isStale()) {
          const msg = err instanceof Error ? err.message : "Could not check watch data pull.";
          setPullCheckResult({ lastPullNoData: false, lastPullError: msg });
          setBannerError(msg);
        }
      } finally {
        if (nativeSyncEpochRef.current === epoch) {
          nativeSyncInFlightRef.current = false;
          setNativeWatchState((prev) => ({ ...prev, syncing: false }));
          setBusy(false);
        }
      }
      return;
    }

    const activeSession = session;
    const originalUid = activeSession.uid;
    const epoch = nativeSyncEpochRef.current;
    const isStale = () =>
      nativeSyncEpochRef.current !== epoch || sessionRef.current?.uid !== originalUid;
    setBusy(true);
    try {
      const nextStatus = await runWithFreshToken(activeSession, async (tok) => {
        const status = await fetchMySyncStatus(tok);
        await loadPersonalMetricsWindow(tok, tz, isStale);
        return status;
      });
      if (isStale()) return;
      setSyncStatus(nextStatus);
      if (isLiveAuthenticated) {
        await refreshLiveWorkspace(
          activeSession,
          activeLeagueId,
          selectedWeek,
          includeProvisionalRef.current,
        );
        if (isStale()) return;
      }
      if (nextStatus.verified) {
        setPullCheckResult({ lastPullNoData: false, lastPullError: null });
        setBannerSuccess("Data pull verified! Your watch totals are synced.");
      } else {
        setPullCheckResult({
          lastPullNoData: nextStatus.status === "token_only_no_data",
          lastPullError: null,
        });
        setBannerError(
          nextStatus.status === "token_only_no_data"
            ? "Watch linked, but 0 records found yet. Check the tips below."
            : "No verified watch data found yet. Link your watch in the mobile app first.",
        );
      }
    } catch (err) {
      if (!isStale()) {
        const msg = err instanceof Error ? err.message : "Could not check data pull.";
        setPullCheckResult({ lastPullNoData: false, lastPullError: msg });
        setBannerError(msg);
      }
    } finally {
      if (nativeSyncEpochRef.current === epoch) {
        setBusy(false);
      }
    }
  }

  async function handlePurgeAllData(): Promise<boolean> {
    if (!session) {
      return false;
    }
    const originalUid = session.uid;
    clearAlerts();
    nativeSyncEpochRef.current += 1;
    const purgeEpoch = nativeSyncEpochRef.current;
    nativeSyncInFlightRef.current = false;
    setBusy(true);
    try {
      await runWithFreshToken(session, purgeAllMyHealthData);
      await clearAllNativeWatchPrefs().catch(() => undefined);
      if (sessionRef.current?.uid !== originalUid || nativeSyncEpochRef.current !== purgeEpoch) {
        return true;
      }
      setNativeWatchState((prev) => ({
        ...prev,
        connected: false,
        lastSyncedAt: null,
        permissionDenied: false,
        syncing: false,
      }));
      setSelectedWatchBrandState(getNativePlatform() === "android" ? "pixel_watch" : "apple_watch");
      setPersonalMetrics([]);
      setPersonalWorkouts([]);
      setMetricsRange(null);
      setAwaitingOnboardingContinue(false);
      setPullCheckResult({ lastPullNoData: false, lastPullError: null });
      prevVerifiedRef.current = null;
      coldLaunchSyncAttemptedRef.current = null;
      setSyncStatus({
        checkedAt: new Date().toISOString(),
        status: "not_connected",
        verified: false,
        activeSource: null,
        activeDeviceLabel: null,
        lastDeviceSyncAt: null,
        watchSnapshotCount: 0,
        watchWorkoutCount: 0,
        latestPull: null,
        methods: [],
        connectedProviders: [],
        verifiedTokenCount: 0,
        realSnapshotCount: 0,
        latestSnapshotDate: null,
        latestProvenance: null,
        verifiedAt: null,
      });
      try {
        if (isLiveAuthenticated) {
          await refreshLiveWorkspace(
            session,
            activeLeagueId,
            selectedWeek,
            includeProvisionalRef.current,
          );
        } else {
          const nextSync = await runWithFreshToken(session, fetchMySyncStatus);
          if (
            sessionRef.current?.uid === originalUid &&
            nativeSyncEpochRef.current === purgeEpoch
          ) {
            setSyncStatus(nextSync);
          }
        }
      } catch {
        // Server deletion succeeded; optimistic unverified reset is already applied.
      }
      if (sessionRef.current?.uid === originalUid && nativeSyncEpochRef.current === purgeEpoch) {
        setBannerSuccess(
          "All personal health data, watch links, and sync tokens have been permanently deleted.",
        );
      }
      return true;
    } catch (err) {
      if (sessionRef.current?.uid === originalUid && nativeSyncEpochRef.current === purgeEpoch) {
        setBannerError(err instanceof Error ? err.message : "Failed to purge health data.");
      }
      return false;
    } finally {
      if (sessionRef.current?.uid === originalUid && nativeSyncEpochRef.current === purgeEpoch) {
        setBusy(false);
      }
    }
  }

  function handleResetDemo() {
    clearAlerts();
    setDemoState(resetDemoState());
    setSelectedWeek(3);
    setBannerSuccess("Reset demo league to initial baseline.");
  }

  const appUrl = serverConfig?.urls?.appUrl ?? "https://app.fantasyfitness.club";
  const browserTimeZone =
    typeof Intl !== "undefined"
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
      : "America/Los_Angeles";
  const activeSyncTimeZone =
    isLiveAuthenticated && liveDetail
      ? (liveDetail.league.memberPreferences?.[currentUserId]?.timeZone ??
        liveDetail.league.timezone)
      : browserTimeZone;

  const showZeroLeagueLaunchpad =
    isDemoHost && session !== null && !workspaceLoading && liveLeagues.length === 0 && !demoOptIn;
  const isProdApp = !isDemoHost;
  const hasProdLeague =
    isProdApp && session !== null && liveDetail !== null && liveLeagues.length > 0;
  const navInput: NavInput = {
    mode: navMode,
    isNative,
    signedIn: navSignedIn,
    leagueCount: navLeagueCount,
    workspaceLoading: navLoading,
  };
  const visibleTabs = computeVisibleTabs(navInput);
  // Sign Out lives in Settings; only surfaces without a Settings tab (demo web) keep it in the header.
  const showHeaderSignOut = !visibleTabs.some((t) => t.id === "settings");

  const brandSubText = !authSettled
    ? "Loading..."
    : isProdApp && !session
      ? isWebViewer
        ? "Web Scoreboard"
        : "Official League Center"
      : workspaceLoading && syncStatus === null
        ? "Loading account..."
        : isProdApp && syncStatus !== null && !syncStatus.verified && liveLeagues.length === 0
          ? isWebViewer
            ? "Setup on Mobile"
            : "Verify Data Sync"
          : isProdApp
            ? (liveDetail?.league.name ??
              (liveLeagues.length > 0 ? "Loading league..." : "My Leagues"))
            : isDemoHost && showZeroLeagueLaunchpad
              ? "No league joined yet"
              : effectiveDetail.league.name;

  const privacyModalElement = (
    <PrivacyModal
      isOpen={privacyModalOpen}
      onClose={() => setPrivacyModalOpen(false)}
      isSignedIn={session !== null}
      onPurgeAllData={handlePurgeAllData}
      onResetDemo={() => {
        handleResetDemo();
        setPrivacyModalOpen(false);
      }}
      onRequireSignIn={() => {
        setPrivacyModalOpen(false);
        void handleSignIn();
      }}
      busy={busy}
    />
  );

  // Production App: minimal loading shell while Firebase session settles
  if (isProdApp && !authSettled) {
    return (
      <div className="auth-gate-shell">
        <div className="auth-gate-card" style={{ alignItems: "center", textAlign: "center" }}>
          <h1 className="auth-title">Fantasy Fitness</h1>
          <p className="muted small" style={{ margin: 0 }}>
            Checking sign-in status...
          </p>
        </div>
      </div>
    );
  }

  // Production App: dedicated Login Page (no demo scoreboard)
  if (isProdApp && !session) {
    return (
      <>
        <LoginView
          busy={busy}
          bannerError={bannerError}
          authFallbackUrl={authFallbackUrl}
          bannerSuccess={bannerSuccess}
          pendingJoinCode={pendingJoinCode}
          invitePreview={invitePreview}
          invitePreviewLoading={invitePreviewLoading}
          mobileApps={serverConfig?.features.mobileApps}
          onDismissPendingInvite={dismissPendingInvite}
          onSignInGoogle={() => void handleSignIn()}
          onSignInApple={() => void handleSignInApple()}
          onOpenPrivacyModal={() => setPrivacyModalOpen(true)}
          isNativeOverride={isNative}
          platformOverride={activePlatform}
        />
        {privacyModalElement}
      </>
    );
  }

  // Production App: loading account & sync status after sign-in
  if (isProdApp && session && workspaceLoading && syncStatus === null) {
    return (
      <div className="auth-gate-shell">
        <div className="auth-gate-card" style={{ alignItems: "center", textAlign: "center" }}>
          <h1 className="auth-title">Fantasy Fitness</h1>
          <p className="muted small" style={{ margin: 0 }}>
            Loading your leagues and sync verification status...
          </p>
        </div>
      </div>
    );
  }

  // Production App: recoverable error state when initial workspace fetch fails
  if (isProdApp && session && workspaceError && syncStatus === null) {
    return (
      <div className="auth-gate-shell">
        <div className="auth-gate-card">
          <h1 className="auth-title">Could not load your account</h1>
          <div className="alert-banner alert-error" role="alert">
            <span>{workspaceError}</span>
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || workspaceLoading}
              onClick={() => {
                if (!session) return;
                setWorkspaceError(null);
                setWorkspaceLoading(true);
                void refreshLiveWorkspace(session)
                  .catch((err: unknown) => {
                    const msg = err instanceof Error ? err.message : "Failed to load leagues.";
                    setWorkspaceError(msg);
                    setBannerError(msg);
                  })
                  .finally(() => setWorkspaceLoading(false));
              }}
            >
              Retry
            </button>
            <button type="button" className="btn btn-dark" onClick={() => void handleSignOut()}>
              <LogOut size={14} aria-hidden="true" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Production App: mandatory post-login Data Sync Verification on native,
  // or mobile app setup handoff on web when not yet verified and in zero leagues.
  if (
    isProdApp &&
    session &&
    syncStatus !== null &&
    ((isWebViewer ? !syncStatus.verified && liveLeagues.length === 0 : !syncStatus.verified) ||
      awaitingOnboardingContinue)
  ) {
    return (
      <div className="app-shell">
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <header className="top-header">
          <div className="header-inner">
            <div className="brand-group">
              <div className="brand-crest">
                <svg width="34" height="34" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                  <path
                    d="M32 6L54 14V30C54 44.2 44.6 54.4 32 59C19.4 54.4 10 44.2 10 30V14L32 6Z"
                    fill="#1D2025"
                    stroke="#CC0000"
                    strokeWidth="3.5"
                  />
                  <path
                    d="M19 34H25.5L29.5 22L35 42L39 30H45"
                    stroke="#FFFFFF"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
              <div className="brand-text">
                <h1 className="brand-title">Fantasy Fitness</h1>
                <p className="brand-sub">{brandSubText}</p>
              </div>
            </div>
            <div className="header-actions">
              {isWebViewer ? <span className="stamp stamp-navy">WEB VIEWER</span> : null}
              {isMockWatchPreview ? (
                <span className="stamp stamp-navy">APP PREVIEW · SAMPLE DATA</span>
              ) : null}
              <button
                type="button"
                className="btn btn-dark btn-sm"
                onClick={() => void handleSignOut()}
              >
                <LogOut size={14} aria-hidden="true" />
                Sign Out
              </button>
            </div>
          </div>
        </header>

        <main id="main-content" ref={mainRef} tabIndex={-1} className="main-container">
          {bannerError ? (
            <div className="alert-banner alert-error" role="alert">
              <span>{bannerError}</span>
            </div>
          ) : null}
          {bannerSuccess ? (
            <div className="alert-banner alert-success" role="status">
              <span>{bannerSuccess}</span>
            </div>
          ) : null}

          <SyncOnboardingView
            displayName={session.displayName}
            timezone={activeSyncTimeZone}
            syncStatus={syncStatus}
            selectedBrand={selectedWatchBrand}
            onSelectBrand={handleSelectWatchBrand}
            pendingJoinCode={pendingJoinCode}
            invitePreview={invitePreview}
            mobileApps={serverConfig?.features.mobileApps}
            nativeWatchState={nativeWatchState}
            lastPullNoData={pullCheckResult.lastPullNoData}
            lastPullError={pullCheckResult.lastPullError}
            onConnectNativeWatch={handleConnectNativeWatch}
            onSyncNativeWatch={handleSyncNativeWatch}
            onDisconnectNativeWatch={handleDisconnectNativeWatch}
            onOpenNativeHealthSettings={handleOpenNativeHealthSettings}
            onOpenPrivacyModal={() => setPrivacyModalOpen(true)}
            onCheckDataPull={handleCheckDataPull}
            onContinue={() => {
              setAwaitingOnboardingContinue(false);
              setActiveTab(landingTab(null, navInput));
            }}
            busy={busy}
            isNativeOverride={isNative}
            platformOverride={activePlatform}
          />
        </main>
        {privacyModalElement}
      </div>
    );
  }

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <header className="top-header">
        <div className="header-inner">
          <div className="brand-group">
            <div className="brand-crest">
              <svg width="34" height="34" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                <path
                  d="M32 6L54 14V30C54 44.2 44.6 54.4 32 59C19.4 54.4 10 44.2 10 30V14L32 6Z"
                  fill="#1D2025"
                  stroke="#CC0000"
                  strokeWidth="3.5"
                />
                <path
                  d="M19 34H25.5L29.5 22L35 42L39 30H45"
                  stroke="#FFFFFF"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <div className="brand-text">
              <h1 className="brand-title">Fantasy Fitness</h1>
              <p className="brand-sub">{brandSubText}</p>
            </div>
          </div>

          <nav className="desktop-nav" aria-label="Primary navigation">
            {visibleTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                className="nav-tab"
                aria-current={activeTab === t.id ? "page" : undefined}
                onClick={() => setActiveTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </nav>

          <div
            className={`header-actions${!session && isNativeApp() && getNativePlatform() === "ios" ? " has-dual-auth" : ""}`}
          >
            {isDemoHost && !isLiveAuthenticated && !showZeroLeagueLaunchpad ? (
              <button type="button" className="btn btn-dark btn-sm" onClick={handleResetDemo}>
                <RotateCcw size={14} aria-hidden="true" />
                Reset Demo
              </button>
            ) : null}

            {session ? (
              <>
                {isWebViewer ? <span className="stamp stamp-navy">WEB VIEWER</span> : null}
                {isMockWatchPreview ? (
                  <span className="stamp stamp-navy">APP PREVIEW · SAMPLE DATA</span>
                ) : null}
                {showHeaderSignOut ? (
                  <button
                    type="button"
                    className="btn btn-dark btn-sm"
                    onClick={() => void handleSignOut()}
                  >
                    <LogOut size={14} aria-hidden="true" />
                    Sign Out
                  </button>
                ) : null}
              </>
            ) : (
              <>
                {isNativeApp() && getNativePlatform() === "ios" ? (
                  <button
                    type="button"
                    className="btn btn-apple btn-sm"
                    disabled={busy}
                    onClick={() => void handleSignInApple()}
                  >
                    Sign in with Apple
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn btn-red btn-sm"
                  disabled={busy}
                  onClick={() => void handleSignIn()}
                >
                  <LogIn size={14} aria-hidden="true" />
                  Sign In with Google
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {isDemoHost && !isLiveAuthenticated && !showZeroLeagueLaunchpad ? (
        <div className="demo-strip">
          <div className="demo-strip-inner">
            <span className="stamp-demo">DEMO</span>
            <span>
              Interactive 16-week sandbox ·{" "}
              <a href={appUrl} className="demo-strip-link">
                Open Real App &rarr;
              </a>
            </span>
            {session && demoOptIn ? (
              <button
                type="button"
                className="btn btn-dark btn-sm"
                onClick={() => {
                  const firstLive = liveLeagues[0];
                  if (firstLive) {
                    void handleSelectLeague(firstLive.leagueId);
                  } else {
                    setDemoOptIn(false);
                    setActiveTab("matchup");
                  }
                }}
              >
                {liveLeagues.length > 0 ? "Back to My League" : "Return to Launchpad"}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {isDemoHost ? (
        !showZeroLeagueLaunchpad ? (
          <ScoreboardTicker
            selectedWeek={selectedWeek}
            totalWeeks={effectiveDetail.league.totalWeeks}
            matchupsData={effectiveMatchups}
            memberProfiles={effectiveDetail.league.memberProfiles}
            currentUserId={currentUserId}
            onSelectWeek={(w) => void handleSelectWeek(w)}
            onJumpToMatchup={() => setActiveTab("matchup")}
          />
        ) : null
      ) : hasProdLeague && liveDetail && liveMatchups && activeTab !== "settings" ? (
        <ScoreboardTicker
          selectedWeek={selectedWeek}
          totalWeeks={liveDetail.league.totalWeeks}
          matchupsData={liveMatchups}
          memberProfiles={liveDetail.league.memberProfiles}
          currentUserId={currentUserId}
          onSelectWeek={(w) => void handleSelectWeek(w)}
          onJumpToMatchup={() => setActiveTab("matchup")}
        />
      ) : null}

      <main id="main-content" ref={mainRef} tabIndex={-1} className="main-container">
        {bannerError ? (
          <div className="alert-banner alert-error" role="alert">
            <span>{bannerError}</span>
            {authFallbackUrl ? (
              <a
                href={authFallbackUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary btn-sm"
              >
                Open in Browser to Sign In
              </a>
            ) : null}
          </div>
        ) : null}

        {bannerSuccess ? (
          <div className="alert-banner alert-success" role="status">
            <span>{bannerSuccess}</span>
          </div>
        ) : null}

        {!session &&
        typeof navigator !== "undefined" &&
        isInAppWebView(navigator.userAgent, isNativeApp()) ? (
          <div className="webview-banner" role="note">
            <span className="small">
              Opening from an in-app browser? Google Sign-In works best in Safari or Chrome — copy
              this link and open outside this app.
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                if (typeof window !== "undefined") {
                  void navigator.clipboard?.writeText(window.location.href).catch(() => undefined);
                }
                setWebViewCopied(true);
                setTimeout(() => setWebViewCopied(false), 2200);
              }}
            >
              {webViewCopied ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                <Copy size={14} aria-hidden="true" />
              )}
              {webViewCopied ? "Copied Link" : "Copy Link"}
            </button>
          </div>
        ) : null}

        {pendingJoinCode ? (
          <div className="ticket-wrap">
            <section className="module" aria-label="League invite ticket">
              <div className="module-bar">
                <h2 className="module-bar-title">
                  <Ticket size={16} aria-hidden="true" />
                  <span>Private League Invite</span>
                </h2>
                <button
                  type="button"
                  className="btn btn-dark btn-sm"
                  onClick={dismissPendingInvite}
                >
                  Dismiss
                </button>
              </div>
              <div className="module-body">
                {invitePreviewLoading ? (
                  <p className="muted small" style={{ margin: 0 }}>
                    Verifying invite ticket...
                  </p>
                ) : invitePreview?.valid ? (
                  <>
                    <div className="ticket-identity">
                      <div className="ticket-identity-main">
                        <div>
                          <h3 className="ticket-league-title">
                            {invitePreview.leagueName ?? "Private Fantasy Fitness League"}
                          </h3>
                          {invitePreview.commissionerName ? (
                            <p className="muted small" style={{ margin: "2px 0 0" }}>
                              Commissioner: {invitePreview.commissionerName}
                            </p>
                          ) : null}
                        </div>
                      </div>
                      <div className="ticket-count-box tabular">
                        <span className="ticket-count-num">
                          {invitePreview.memberCount ?? 1}/{invitePreview.maxMembers ?? 12}
                        </span>
                        <span className="ticket-count-label">Managers</span>
                      </div>
                    </div>

                    <div className="ticket-specs">
                      <div className="ticket-spec-tile">
                        <div className="ticket-spec-k">Roster</div>
                        <div className="ticket-spec-v tabular">
                          {invitePreview.memberCount ?? 1} / {invitePreview.maxMembers ?? 12} Joined
                        </div>
                      </div>
                      <div className="ticket-spec-tile">
                        <div className="ticket-spec-k">Season</div>
                        <div className="ticket-spec-v tabular">
                          {invitePreview.totalWeeks ?? 16} Weeks (
                          {invitePreview.regularSeasonWeeks ?? 13} Reg)
                        </div>
                      </div>
                      <div className="ticket-spec-tile">
                        <div className="ticket-spec-k">Time Zone</div>
                        <div className="ticket-spec-v">
                          {invitePreview.timezone ?? "America/Los_Angeles"}
                        </div>
                      </div>
                      <div className="ticket-spec-tile">
                        <div className="ticket-spec-k">Kickoff</div>
                        <div className="ticket-spec-v tabular">
                          {invitePreview.seasonStartDate
                            ? formatCalendarDate(invitePreview.seasonStartDate)
                            : "Upcoming Monday"}
                        </div>
                      </div>
                    </div>

                    <div className="ticket-stub">
                      {isWebViewer ? (
                        <div style={{ width: "100%" }}>
                          <MobileAppCallout
                            compact
                            heading="Join This League in the Mobile App"
                            body="Copy your invite code and paste it in the Fantasy Fitness iOS or Android app after linking your watch."
                            mobileApps={serverConfig?.features.mobileApps}
                            pendingJoinCode={pendingJoinCode}
                          />
                        </div>
                      ) : session ? (
                        <>
                          <div className="field-group" style={{ flex: "1 1 220px" }}>
                            <label htmlFor="ticket-team-name" className="field-label">
                              Team Display Name
                            </label>
                            <input
                              id="ticket-team-name"
                              type="text"
                              className="input"
                              maxLength={40}
                              value={pendingJoinTeamName}
                              onChange={(e) => setPendingJoinTeamName(e.target.value)}
                              placeholder="Your Team Name"
                            />
                          </div>
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={busy}
                            onClick={() => void handleJoinFromPreview()}
                          >
                            Accept Invite &amp; Join League
                          </button>
                        </>
                      ) : (
                        <>
                          <span className="muted small">
                            Sign in to claim your spot in this private league.
                          </span>
                          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                            {isNativeApp() && getNativePlatform() === "ios" ? (
                              <button
                                type="button"
                                className="btn btn-apple"
                                disabled={busy}
                                onClick={() => void handleSignInApple()}
                              >
                                <LogIn size={14} aria-hidden="true" />
                                Sign in with Apple
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="btn btn-red"
                              disabled={busy}
                              onClick={() => void handleSignIn()}
                            >
                              <LogIn size={14} aria-hidden="true" />
                              Sign In with Google to Join
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </>
                ) : (
                  <div
                    className="ticket-stub"
                    style={{ borderTop: "none", marginTop: 0, paddingTop: 0 }}
                  >
                    <span className="muted small">
                      {invitePreview?.message ??
                        "This invite code is invalid, revoked, maxed out, or expired."}
                    </span>
                  </div>
                )}
              </div>
            </section>
          </div>
        ) : null}

        {isDemoHost &&
        showZeroLeagueLaunchpad &&
        (activeTab === "matchup" || activeTab === "standings") ? (
          <section className="launchpad-wrap" aria-label="League onboarding launchpad">
            <div className="module">
              <div className="module-bar">
                <h2 className="module-bar-title">
                  <Trophy size={16} aria-hidden="true" />
                  <span>Welcome, {session?.displayName ?? "Manager"} — Season Launchpad</span>
                </h2>
              </div>
              <div className="module-body">
                <div className="grid-2">
                  <div className="launchpad-panel">
                    <h3>Create a Private League</h3>
                    <p className="muted small" style={{ margin: 0 }}>
                      Configure your Monday kickoff, 16-week schedule, timezone, and private invite
                      links for your friends.
                    </p>
                    <div>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => setActiveTab("leagues")}
                      >
                        Configure New League
                      </button>
                    </div>
                  </div>

                  <div className="launchpad-panel join-panel">
                    <h3>Join with an Invite Code</h3>
                    <p className="muted small" style={{ margin: 0 }}>
                      Already got a commissioner link or code? Paste it below to jump straight onto
                      the roster.
                    </p>
                    <form
                      style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!launchpadJoinCode.trim()) return;
                        void handleJoinByCode(launchpadJoinCode.trim()).then((ok) => {
                          if (ok) setLaunchpadJoinCode("");
                        });
                      }}
                    >
                      <div className="field-group" style={{ flex: "1 1 180px" }}>
                        <label htmlFor="launchpad-join-code" className="field-label">
                          Invite code
                        </label>
                        <input
                          id="launchpad-join-code"
                          type="text"
                          className="input"
                          value={launchpadJoinCode}
                          onChange={(e) => setLaunchpadJoinCode(e.target.value)}
                          placeholder="ff_inv_..."
                        />
                      </div>
                      <button
                        type="submit"
                        className="btn btn-turf"
                        disabled={busy || !launchpadJoinCode.trim()}
                      >
                        Join League
                      </button>
                    </form>
                  </div>
                </div>
              </div>
              <div className="launchpad-sandbox-bar">
                <span className="muted small">
                  Connect your Apple Watch, Garmin, Pixel Watch, or WHOOP now — or explore the
                  interactive sandbox first.
                </span>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setActiveTab("ally-sync")}
                  >
                    <Watch size={14} aria-hidden="true" />
                    Set Up Watch Sync
                  </button>
                  <button
                    type="button"
                    className="btn btn-dark btn-sm"
                    onClick={() => {
                      setDemoOptIn(true);
                      setActiveLeagueId("lg_demo");
                      setSelectedWeek(3);
                    }}
                  >
                    Try 16-Week Demo Sandbox
                  </button>
                </div>
              </div>
            </div>
          </section>
        ) : null}

        {isDemoHost &&
        activeTab === "matchup" &&
        !showZeroLeagueLaunchpad &&
        session !== null &&
        !workspaceLoading &&
        !watchBannerDismissed &&
        !(
          nativeWatchState.connected ||
          personalMetrics.some(
            (m) =>
              m.provenance === "watch" || m.provenance === "shortcut" || m.provenance === "oauth",
          )
        ) ? (
          <aside className="watch-nudge-banner" aria-label="Connect your watch">
            <div className="watch-nudge-lead">
              <Watch size={16} color="var(--navy)" aria-hidden="true" />
              <div className="watch-nudge-copy">
                <strong className="watch-nudge-title">Connect Your Watch (30 sec)</strong>
                <span className="watch-nudge-sub">
                  Apple Watch, Garmin, Pixel Watch, or WHOOP — automatic daily points.
                </span>
              </div>
            </div>
            <div className="watch-nudge-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm watch-nudge-cta"
                onClick={() => setActiveTab("ally-sync")}
              >
                Connect Watch
              </button>
              <button
                type="button"
                className="watch-nudge-dismiss"
                aria-label="Dismiss connect watch banner"
                onClick={handleDismissWatchBanner}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </aside>
        ) : null}

        {isProdApp &&
        !hasProdLeague &&
        (activeTab === "matchup" || activeTab === "standings" || activeTab === "ally-sync") ? (
          liveLeagues.length > 0 && (workspaceLoading || busy) ? (
            <section
              className="module"
              role="status"
              aria-live="polite"
              aria-busy="true"
              aria-label="Loading active league"
            >
              <div className="module-bar">
                <h2 className="module-bar-title">
                  <Trophy size={16} aria-hidden="true" />
                  <span>Loading Active League</span>
                </h2>
              </div>
              <div className="module-body">
                <p className="muted small" style={{ margin: 0 }}>
                  Fetching your league schedule, matchups, and standings...
                </p>
              </div>
            </section>
          ) : liveLeagues.length > 0 ? (
            <section className="module" aria-label="Could not load active league">
              <div className="module-bar">
                <h2 className="module-bar-title">
                  <Trophy size={16} aria-hidden="true" />
                  <span>Could Not Load Active League</span>
                </h2>
              </div>
              <div className="module-body">
                <p className="muted small" style={{ margin: "0 0 12px" }}>
                  {bannerError
                    ? "We couldn't load details for this league right now. Retry below or pick another league."
                    : (workspaceError ?? "We couldn't load details for this league right now.")}
                </p>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      const targetId = liveLeagues.some((lg) => lg.leagueId === activeLeagueId)
                        ? activeLeagueId
                        : (liveLeagues[0]?.leagueId ?? "");
                      if (targetId) {
                        void handleSelectLeague(targetId);
                      }
                    }}
                  >
                    Retry Loading League
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setActiveTab("leagues")}
                  >
                    Go to My Leagues
                  </button>
                </div>
              </div>
            </section>
          ) : isWebViewer ? (
            <section className="module" aria-label="No league joined yet">
              <div className="module-bar">
                <h2 className="module-bar-title">
                  <Trophy size={16} aria-hidden="true" />
                  <span>No League Joined Yet</span>
                </h2>
                <span className="stamp stamp-navy">WEB VIEWER</span>
              </div>
              <div className="module-body">
                <MobileAppCallout
                  heading="Create or Join a League in the Mobile App"
                  body="Your watch is verified! Open the Fantasy Fitness iOS or Android app to create a private league or paste an invite code. Once joined, your live matchups and standings appear here automatically."
                  mobileApps={serverConfig?.features.mobileApps}
                  pendingJoinCode={pendingJoinCode}
                />
              </div>
            </section>
          ) : (
            <section className="module" aria-label="No league selected">
              <div className="module-bar">
                <h2 className="module-bar-title">
                  <Trophy size={16} aria-hidden="true" />
                  <span>No League Selected Yet</span>
                </h2>
              </div>
              <div className="module-body">
                <p className="muted small" style={{ margin: "0 0 12px" }}>
                  Create a new private league or join one with an invite code in{" "}
                  <strong>My Leagues</strong> to view matchups, standings, and Ally Flex picks.
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setActiveTab("leagues")}
                >
                  Go to My Leagues
                </button>
              </div>
            </section>
          )
        ) : null}

        {activeTab === "matchup" &&
        ((isDemoHost && !showZeroLeagueLaunchpad) || (isProdApp && hasProdLeague)) ? (
          <MatchupView
            detail={effectiveDetail}
            matchupsData={effectiveMatchups}
            standingsData={effectiveStandings}
            selectedWeek={selectedWeek}
            onSelectWeek={(w) => void handleSelectWeek(w)}
            currentUserId={currentUserId}
            isDemoSession={!isLiveAuthenticated}
            freshInviteCode={freshInviteCode}
            inviteCount={liveInvites.filter((inv) => !inv.revokedAt).length}
            onLoadIrPreview={handleLoadIrPreview}
            onTriggerIrPass={handleTriggerIrPass}
            onJumpToAllyTab={() => setActiveTab("ally-sync")}
            onJumpToLeaguesTab={() => setActiveTab("leagues")}
            onUpdateMyTeamName={handleUpdateMyTeamName}
            onMintAndCopyInvite={handleMintAndCopyInvite}
            onLockSchedule={handleLockSchedule}
            chatMessages={
              isLiveAuthenticated
                ? liveChatMessages
                : getDemoMessages(demoState).filter(
                    (m) => !blockedUsers.some((b) => b.blockedUid === m.authorUid),
                  )
            }
            chatLoading={chatLoading}
            chatWeekFilter={chatWeekFilter}
            onChangeChatWeekFilter={setChatWeekFilter}
            onRefreshChat={handleRefreshChat}
            onPostChatMessage={handlePostChatMessage}
            onToggleChatReaction={handleToggleChatReaction}
            onDeleteChatMessage={handleDeleteChatMessage}
            onReportChatMessage={handleReportChatMessage}
            onMuteChatAuthor={handleMuteChatAuthor}
            busy={busy}
            readOnlyViewer={isWebViewer}
            mobileApps={serverConfig?.features.mobileApps}
          />
        ) : null}

        {activeTab === "ally-sync" && (isDemoHost || (isProdApp && hasProdLeague)) ? (
          <AllyAndSyncView
            key={`${sessionUid ?? "demo"}:${activeLeagueId}`}
            detail={effectiveDetail}
            matchupsData={effectiveMatchups}
            selectedWeek={selectedWeek}
            currentUserId={currentUserId}
            isDemoSession={!session}
            inZeroLeagueLaunchpad={showZeroLeagueLaunchpad}
            showInlineSyncHub={isDemoHost}
            savedAllyPicksByWeek={savedAllyPicksByWeek}
            playoffMatchups={effectiveStandings.playoffBracket?.matchups}
            onLoadWeekPicks={handleLoadWeekPicks}
            syncStatus={syncStatus}
            selectedBrand={selectedWatchBrand}
            onSelectBrand={handleSelectWatchBrand}
            lastPullNoData={pullCheckResult.lastPullNoData}
            lastPullError={pullCheckResult.lastPullError}
            mobileApps={serverConfig?.features.mobileApps}
            nativeWatchState={nativeWatchState}
            onConnectNativeWatch={handleConnectNativeWatch}
            onSyncNativeWatch={handleSyncNativeWatch}
            onDisconnectNativeWatch={handleDisconnectNativeWatch}
            onOpenNativeHealthSettings={handleOpenNativeHealthSettings}
            personalMetrics={personalMetrics}
            personalWorkouts={personalWorkouts}
            metricsRange={metricsRange}
            onCheckDataPull={handleCheckDataPull}
            onJumpToLeaguesTab={() => setActiveTab("leagues")}
            onJumpToSettingsTab={() => setActiveTab("settings")}
            onOpenPrivacyModal={() => setPrivacyModalOpen(true)}
            onSaveAllyPick={handleSaveAllyPick}
            busy={busy}
            readOnlyViewer={isWebViewer}
          />
        ) : null}

        {activeTab === "standings" &&
        ((isDemoHost && !showZeroLeagueLaunchpad) || (isProdApp && hasProdLeague)) ? (
          <StandingsView
            standingsData={effectiveStandings}
            includeProvisional={includeProvisional}
            onToggleProvisional={(next) => void handleToggleProvisional(next)}
            currentUserId={currentUserId}
            useLeagueMedian={effectiveDetail.league.useLeagueMedian}
            consolationBracketName={effectiveDetail.league.consolationBracketName}
          />
        ) : null}

        {activeTab === "leagues" ? (
          <LeaguesView
            key={`${sessionUid ?? "demo"}:${activeLeagueId}`}
            leagues={effectiveLeagues}
            activeLeagueId={activeLeagueId}
            detail={effectiveDetail}
            hasActiveLeague={isDemoHost ? true : hasProdLeague}
            syncVerified={isDemoHost ? true : Boolean(syncStatus?.verified)}
            invites={liveInvites}
            freshInviteCode={freshInviteCode}
            currentUserId={currentUserId}
            isDemoSession={!session}
            onSelectLeague={(id) => void handleSelectLeague(id)}
            onOpenMatchup={(id) => {
              void handleSelectLeague(id);
              setActiveTab("matchup");
            }}
            onJumpToSettings={() => setActiveTab("settings")}
            syncStatus={isDemoHost ? undefined : syncStatus}
            onCreateLeague={handleCreateLeague}
            onJoinByCode={handleJoinByCode}
            onMintInvite={handleMintInvite}
            onRevokeInvite={handleRevokeInvite}
            onPublishRuleset={handlePublishRuleset}
            onUpdateLeagueSettings={handleUpdateLeagueSettings}
            onDropMember={handleDropMember}
            onLockSchedule={handleLockSchedule}
            onLeaveLeague={handleLeaveLeague}
            onDeleteLeague={handleDeleteLeague}
            onRequireSignIn={() => void handleSignIn()}
            busy={busy}
            readOnlyViewer={isWebViewer}
            mobileApps={serverConfig?.features.mobileApps}
          />
        ) : null}

        {activeTab === "settings" && ((isProdApp && session) || (isDemoHost && isNative)) ? (
          <SettingsView
            displayName={session?.displayName ?? "Demo Manager"}
            profile={myProfile}
            defaultTeamName={
              (liveDetail?.league.memberProfiles[currentUserId]?.displayName ||
                session?.displayName) ??
              undefined
            }
            onSaveProfile={session ? handleSaveProfile : undefined}
            timezone={activeSyncTimeZone}
            syncStatus={syncStatus}
            selectedBrand={selectedWatchBrand}
            onSelectBrand={handleSelectWatchBrand}
            mobileApps={serverConfig?.features.mobileApps}
            nativeWatchState={nativeWatchState}
            lastPullNoData={pullCheckResult.lastPullNoData}
            lastPullError={pullCheckResult.lastPullError}
            onConnectNativeWatch={handleConnectNativeWatch}
            onSyncNativeWatch={handleSyncNativeWatch}
            onDisconnectNativeWatch={handleDisconnectNativeWatch}
            onOpenNativeHealthSettings={handleOpenNativeHealthSettings}
            onOpenPrivacyModal={() => setPrivacyModalOpen(true)}
            onCheckDataPull={handleCheckDataPull}
            onSignOut={() => void handleSignOut()}
            blockedUsers={blockedUsers}
            onUnmuteUser={handleUnmuteUser}
            onDeleteAccount={session ? handleDeleteAccount : undefined}
            busy={busy}
            isNativeOverride={isNative}
            platformOverride={activePlatform}
          />
        ) : null}
      </main>

      <footer className="app-footer">
        <div className="app-footer-inner">
          <span className="small muted">
            Fantasy Fitness · Private wearable matchups · Only aggregated weekly points are shared
          </span>
        </div>
      </footer>

      <nav
        className={`mobile-bottom-nav has-${visibleTabs.length}-tabs`}
        aria-label="Mobile bottom navigation"
      >
        {visibleTabs.map((t) => {
          const Icon =
            t.id === "matchup"
              ? Trophy
              : t.id === "ally-sync"
                ? Watch
                : t.id === "standings"
                  ? Award
                  : t.id === "settings"
                    ? Settings
                    : Shield;
          return (
            <button
              key={t.id}
              type="button"
              className="mobile-tab"
              aria-current={activeTab === t.id ? "page" : undefined}
              onClick={() => setActiveTab(t.id)}
            >
              <Icon size={18} aria-hidden="true" />
              <span>{t.mobileLabel}</span>
            </button>
          );
        })}
      </nav>

      {privacyModalElement}
    </div>
  );
}
