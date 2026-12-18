import { App as CapApp } from "@capacitor/app";
import type { ParsedHealthImportBatch } from "@fantasy-fitness/connectors/import-parser";
import {
  localDateTimeToUtcIso,
  type MetricCategory,
  type ScoringPresetId,
  type ScoringRuleset,
} from "@fantasy-fitness/scoring-engine";
import { onAuthStateChanged } from "firebase/auth";
import {
  Award,
  Check,
  Copy,
  LogIn,
  LogOut,
  RotateCcw,
  Shield,
  Ticket,
  Trophy,
  Watch,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AllyAndSyncView } from "./components/AllyAndSyncView.js";
import { LeaguesView } from "./components/LeaguesView.js";
import { MatchupView } from "./components/MatchupView.js";
import { PrivacyModal } from "./components/PrivacyModal.js";
import { ScoreboardTicker } from "./components/ScoreboardTicker.js";
import { StandingsView } from "./components/StandingsView.js";
import {
  createPrivateLeague,
  deleteLeague,
  deleteLeagueMessage,
  disconnectOAuthProvider,
  dropLeagueMember,
  exchangeOAuthCallback,
  fetchIrPreview,
  fetchLeagueDetail,
  fetchOAuthConnections,
  fetchPublicConfig,
  fetchStandings,
  fetchWeekMatchups,
  getMyMetrics,
  ingestDailyMetrics,
  joinPrivateLeague,
  leaveLeague,
  listInvites,
  listLeagueMessages,
  listMyLeagues,
  listSyncTokens,
  lockLeagueSchedule,
  mintInvite,
  mintSyncToken,
  postLeagueMessage,
  previewLeagueInvite,
  publishNextRuleset,
  purgeAllMyHealthData,
  revokeInvite,
  revokeSyncToken,
  saveAllyPick,
  simulateDemoLeague,
  startOAuthConnection,
  syncOAuthProvider,
  testIngestToken,
  toggleLeagueMessageReaction,
  triggerIrPass,
  updateLeagueSettings,
  updateMemberSelfPreferences,
  updateMyTeamName,
} from "./lib/api.js";
import {
  applyDemoIrPass,
  applyDemoManualMetrics,
  applyDemoWatchSim,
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
  buildJoinShareUrl,
  extractJoinCodeFromSearch,
  extractTabFromSearch,
  formatCalendarDate,
  isInAppWebView,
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
  isNativeApp,
  openExternalUrl,
  resolveSafeExternalUrl,
} from "./lib/native-platform.js";
import type {
  AllowedMessageReaction,
  AppTab,
  IngestTokenSummary,
  InvitePreviewResponse,
  InviteSummary,
  IrPreviewResponse,
  LeagueDetailResponse,
  LeagueMessageRecord,
  LeagueRecord,
  MatchupsResponse,
  MemberPreferencesPatch,
  OAuthConnectionSummary,
  OAuthProvider,
  PersonalSnapshotEntry,
  PersonalWorkoutEntry,
  PublicServerConfig,
  StandingsResponse,
  UpdateLeagueSettingsPayload,
} from "./lib/types.js";

const PENDING_JOIN_STORAGE_KEY = "ff_pending_join_code";

function getInitialPendingJoinCode(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  const fromUrl = extractJoinCodeFromSearch(window.location.search);
  if (fromUrl) {
    try {
      window.sessionStorage.setItem(PENDING_JOIN_STORAGE_KEY, fromUrl);
    } catch {
      // Ignore storage access errors in private browsing.
    }
    return fromUrl;
  }
  try {
    return window.sessionStorage.getItem(PENDING_JOIN_STORAGE_KEY);
  } catch {
    return null;
  }
}

const TABS: { id: AppTab; label: string; mobileLabel: string }[] = [
  { id: "matchup", label: "Matchup", mobileLabel: "Matchup" },
  { id: "ally-sync", label: "Roster & Sync", mobileLabel: "Roster" },
  { id: "standings", label: "Standings", mobileLabel: "Standings" },
  { id: "leagues", label: "League", mobileLabel: "League" },
];

const CATEGORY_DISPLAY_NAMES: Record<MetricCategory, string> = {
  steps: "Steps",
  sleep: "Sleep Quality",
  zone2Minutes: "Zone 2 Aerobic",
  activeMinutes: "Active Minutes",
};

export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>(() =>
    typeof window !== "undefined"
      ? (extractTabFromSearch(window.location.search) ?? "matchup")
      : "matchup",
  );
  const [serverConfig, setServerConfig] = useState<PublicServerConfig | null>(null);
  const [authSettled, setAuthSettled] = useState<boolean>(false);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [demoState, setDemoState] = useState<DemoState>(() => loadDemoState());
  const [demoOptIn, setDemoOptIn] = useState<boolean>(false);
  const [workspaceLoading, setWorkspaceLoading] = useState<boolean>(false);

  const [selectedWeek, setSelectedWeek] = useState<number>(3);
  const [includeProvisional, setIncludeProvisional] = useState<boolean>(false);

  const [liveLeagues, setLiveLeagues] = useState<LeagueRecord[]>([]);
  const [activeLeagueId, setActiveLeagueId] = useState<string>("lg_demo");
  const [liveDetail, setLiveDetail] = useState<LeagueDetailResponse | null>(null);
  const [liveMatchups, setLiveMatchups] = useState<MatchupsResponse | null>(null);
  const [liveStandings, setLiveStandings] = useState<StandingsResponse | null>(null);
  const [liveInvites, setLiveInvites] = useState<InviteSummary[]>([]);
  const [liveTokens, setLiveTokens] = useState<IngestTokenSummary[]>([]);
  const [oauthAvailable, setOauthAvailable] = useState<{ strava: boolean; fitbit: boolean }>({
    strava: false,
    fitbit: false,
  });
  const [oauthConnections, setOauthConnections] = useState<OAuthConnectionSummary[]>([]);
  const [liveChatMessages, setLiveChatMessages] = useState<LeagueMessageRecord[]>([]);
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
  const [freshTokenSecret, setFreshTokenSecret] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [authFallbackUrl, setAuthFallbackUrl] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState<boolean>(false);

  const sessionRef = useRef<AuthSession | null>(null);
  sessionRef.current = session;
  const includeProvisionalRef = useRef<boolean>(includeProvisional);
  includeProvisionalRef.current = includeProvisional;
  const mainRef = useRef<HTMLElement>(null);
  const lastFocusedTabRef = useRef<AppTab>(activeTab);
  const oauthHandledRef = useRef<boolean>(false);
  const nativeSyncEpochRef = useRef<number>(0);
  const nativeSyncInFlightRef = useRef<boolean>(false);

  useEffect(() => {
    let active = true;
    let unsubscribeAuth: (() => void) | undefined;
    void fetchPublicConfig()
      .then((cfg) => {
        if (!active) return;
        setServerConfig(cfg);
        setOauthAvailable(cfg.features.oauth ?? { strava: false, fitbit: false });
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
              appleWatchShortcuts: true,
              appleShortcutUrl: null,
              oauth: { strava: false, fitbit: false },
            },
          });
          setOauthAvailable({ strava: false, fitbit: false });
          setAuthSettled(true);
        }
      });
    return () => {
      active = false;
      unsubscribeAuth?.();
    };
  }, []);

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

  const loadPersonalMetricsWindow = useCallback(async (token: string, timeZone: string) => {
    const res = await getMyMetrics(token, { timeZone });
    setPersonalMetrics(res.snapshots);
    setPersonalWorkouts(res.workouts);
    setMetricsRange(res.from && res.to ? { from: res.from, to: res.to } : null);
  }, []);

  const loadLeagueChat = useCallback(async (token: string, leagueId: string) => {
    setChatLoading(true);
    try {
      const res = await listLeagueMessages(token, leagueId, { limit: 60 });
      const ordered = [...res.messages].sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
      );
      setLiveChatMessages(ordered);
    } catch {
      setLiveChatMessages([]);
    } finally {
      setChatLoading(false);
    }
  }, []);

  const loadOAuthState = useCallback(async (token: string) => {
    try {
      const res = await fetchOAuthConnections(token);
      setOauthAvailable(res.available);
      setOauthConnections(res.connections);
    } catch {
      // Preserve last known OAuth configuration on transient read error.
    }
  }, []);

  const refreshLiveWorkspace = useCallback(
    async (
      currentSession: AuthSession,
      targetLeagueId?: string,
      targetWeek?: number,
      provisionalFlag = includeProvisionalRef.current,
    ) => {
      const token = await currentSession.getToken();
      const [leaguesRes, tokensRes] = await Promise.all([
        listMyLeagues(token),
        listSyncTokens(token),
        loadOAuthState(token),
      ]);
      if (sessionRef.current?.uid !== currentSession.uid) {
        return;
      }
      setLiveLeagues(leaguesRes.leagues);
      setLiveTokens(tokensRes.tokens);

      const chosenId = targetLeagueId ?? leaguesRes.leagues[0]?.leagueId;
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
        await loadPersonalMetricsWindow(token, fallbackTz);
        return;
      }

      setActiveLeagueId(chosenId);
      const detail = await fetchLeagueDetail(token, chosenId);
      if (sessionRef.current?.uid !== currentSession.uid) {
        return;
      }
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

      const [matchups, standings, openMatchups] = await Promise.all([
        fetchWeekMatchups(token, chosenId, wk),
        fetchStandings(token, chosenId, provisionalFlag),
        openWk !== undefined && openWk !== wk
          ? fetchWeekMatchups(token, chosenId, openWk)
          : Promise.resolve(null),
        loadPersonalMetricsWindow(token, mySyncTimeZone),
        loadLeagueChat(token, chosenId),
      ]);
      if (sessionRef.current?.uid !== currentSession.uid) {
        return;
      }
      setLiveMatchups(matchups);
      setLiveStandings(standings);
      recordMatchupPick(chosenId, wk, currentSession.uid, matchups);
      if (openMatchups && openWk !== undefined) {
        recordMatchupPick(chosenId, openWk, currentSession.uid, openMatchups);
      }

      if (detail.league.commissionerUid === currentSession.uid) {
        const inv = await listInvites(token, chosenId);
        if (sessionRef.current?.uid !== currentSession.uid) {
          return;
        }
        setLiveInvites(inv.invites);
      } else {
        setLiveInvites([]);
      }
    },
    [recordMatchupPick, loadPersonalMetricsWindow, loadLeagueChat, loadOAuthState],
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
      setLiveLeagues([]);
      setLiveDetail(null);
      setLiveMatchups(null);
      setLiveStandings(null);
      setLiveInvites([]);
      setLiveTokens([]);
      setOauthConnections([]);
      setLiveChatMessages([]);
      setChatLoading(false);
      setLiveAllyPicks({});
      setPersonalMetrics([]);
      setPersonalWorkouts([]);
      setMetricsRange(null);
      setFreshTokenSecret(null);
      setFreshInviteCode(null);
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
    setFreshTokenSecret(null);
    setFreshInviteCode(null);
    setWorkspaceLoading(true);
    void refreshLiveWorkspace(sessionRef.current)
      .catch((err: unknown) => {
        setBannerError(err instanceof Error ? err.message : "Failed to load leagues.");
      })
      .finally(() => {
        setWorkspaceLoading(false);
      });
  }, [sessionUid, refreshLiveWorkspace]);

  useEffect(() => {
    if (typeof window === "undefined" || window.location.pathname !== "/oauth/callback") {
      return;
    }
    if (!authSettled || oauthHandledRef.current) {
      return;
    }
    const url = new URL(window.location.href);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const oauthError = url.searchParams.get("error");
    oauthHandledRef.current = true;
    window.history.replaceState({}, "", "/");
    setActiveTab("ally-sync");

    if (oauthError) {
      setBannerError("Watch connection was canceled or denied. You can retry anytime.");
      return;
    }
    if (!code || !state) {
      return;
    }
    if (!session) {
      setBannerError("Please sign in with Google first, then reconnect your watch app.");
      return;
    }

    const tz =
      typeof Intl !== "undefined"
        ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
        : "America/Los_Angeles";
    setBusy(true);
    void session
      .getToken()
      .then((token) => exchangeOAuthCallback(token, { code, state, timeZone: tz }))
      .then(async (result) => {
        await refreshLiveWorkspace(session);
        const label = result.connection.provider === "strava" ? "Strava" : "Fitbit";
        setBannerSuccess(
          `Connected ${label}! Imported ${result.snapshotsUpserted} day(s) and ${result.workoutsUpserted} workout(s).`,
        );
      })
      .catch((err: unknown) => {
        setBannerError(
          err instanceof Error ? err.message : "Could not finish connecting your watch.",
        );
      })
      .finally(() => {
        setBusy(false);
      });
  }, [authSettled, session, refreshLiveWorkspace]);

  const demoDetail = getDemoLeagueDetail(demoState);
  const effectiveDetail = isLiveAuthenticated && liveDetail ? liveDetail : demoDetail;
  const effectiveMatchups =
    isLiveAuthenticated && liveMatchups ? liveMatchups : getDemoMatchups(demoState, selectedWeek);
  const effectiveStandings =
    isLiveAuthenticated && liveStandings
      ? liveStandings
      : getDemoStandings(demoState, includeProvisional);
  const effectiveLeagues = session ? [...liveLeagues, demoDetail.league] : [demoDetail.league];
  const currentUserId = isLiveAuthenticated && session ? session.uid : DEMO_USER_ID;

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
    const handlePromise = CapApp.addListener("appStateChange", ({ isActive }) => {
      if (!isActive || removed || !sessionRef.current || nativeSyncInFlightRef.current) return;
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
              const idToken = await activeSession.getToken();
              if (isStale()) return;
              const tokenRes = await listSyncTokens(idToken);
              if (isStale()) return;
              setLiveTokens(tokenRes.tokens);
              await loadPersonalMetricsWindow(idToken, tz);
            }
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (nativeSyncEpochRef.current === epoch) {
            nativeSyncInFlightRef.current = false;
          }
        });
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
      setBannerError(
        "Google Sign-In is waiting for live environment configuration. You can test every matchup, Ally Flex lock, and workout feature right now in Interactive Demo Mode.",
      );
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
      setBannerError("Sign in with Apple is waiting for live environment configuration.");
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

  async function handleConnectNativeWatch(): Promise<void> {
    if (!session) {
      void handleSignIn();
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
      setNativeWatchState((prev) => ({
        ...prev,
        connected: true,
        permissionDenied: false,
        lastSyncedAt: result.syncedAt ?? prev.lastSyncedAt,
      }));
      if (isLiveAuthenticated) {
        await refreshLiveWorkspace(activeSession, activeLeagueId, selectedWeek, includeProvisional);
      } else {
        const idToken = await activeSession.getToken();
        if (isStale()) return;
        const tokenRes = await listSyncTokens(idToken);
        if (isStale()) return;
        setLiveTokens(tokenRes.tokens);
        await loadPersonalMetricsWindow(idToken, tz);
      }
      if (isStale()) return;
      setBannerSuccess(
        result.daysSynced > 0
          ? `Watch connected! Synced ${result.daysSynced} day(s) and ${result.workoutsSynced} workout(s).`
          : "Watch connected! New activity will sync automatically whenever you open the app.",
      );
    } catch (err) {
      if (!isStale()) {
        setBannerError(err instanceof Error ? err.message : "Could not connect watch sync.");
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
        connected: true,
        lastSyncedAt: result.syncedAt ?? prev.lastSyncedAt,
      }));
      if (isLiveAuthenticated) {
        await refreshLiveWorkspace(activeSession, activeLeagueId, selectedWeek, includeProvisional);
      } else {
        const idToken = await activeSession.getToken();
        if (isStale()) return;
        const tokenRes = await listSyncTokens(idToken);
        if (isStale()) return;
        setLiveTokens(tokenRes.tokens);
        await loadPersonalMetricsWindow(idToken, tz);
      }
      if (isStale()) return;
      setBannerSuccess(
        result.daysSynced > 0
          ? `Synced ${result.daysSynced} day(s) and ${result.workoutsSynced} workout(s) from your watch.`
          : "Your watch stats are already up to date.",
      );
    } catch (err) {
      if (!isStale()) {
        setBannerError(err instanceof Error ? err.message : "Could not sync watch data.");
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
          const idToken = await activeSession.getToken();
          const { tokens } = await listSyncTokens(idToken);
          const matchingTokens = tokens.filter((t) => !t.revokedAt && t.label === label);
          for (const matching of matchingTokens) {
            await revokeSyncToken(idToken, matching.tokenId);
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
      if (activeSession && sessionRef.current?.uid === originalUid) {
        if (isLiveAuthenticated) {
          await refreshLiveWorkspace(
            activeSession,
            activeLeagueId,
            selectedWeek,
            includeProvisional,
          );
        } else {
          const idToken = await activeSession.getToken();
          if (sessionRef.current?.uid === originalUid) {
            setLiveTokens((await listSyncTokens(idToken)).tokens);
          }
        }
      }
      if (revokeFailureMessage) {
        setBannerError(
          `Disconnected on this device, but could not revoke the server sync code (${revokeFailureMessage}). Retry revoking it under Advanced & Automation Setup.`,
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
      setActiveLeagueId("lg_demo");
      setSelectedWeek(3);
      setLiveAllyPicks({});
      setFreshTokenSecret(null);
      setFreshInviteCode(null);
      setPendingJoinTeamName("");
      setLaunchpadJoinCode("");
      dismissPendingInvite();
      setBannerSuccess("Signed out. Switched back to Interactive Demo Mode.");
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

  async function handleSubmitManualMetrics(payload: {
    localDate: string;
    steps: number;
    sleepMinutes: number;
    zone2Minutes: number;
    activeMinutes: number;
    workoutMinutes: number;
    vo2Max?: number | undefined;
    restingHr?: number | undefined;
    clearManualWorkoutDates?: string[] | undefined;
  }): Promise<boolean> {
    clearAlerts();
    setBusy(true);
    try {
      const saveLiveAccount = session !== null && (!demoOptIn || activeLeagueId !== "lg_demo");
      if (saveLiveAccount && session) {
        const token = await session.getToken();
        const myPrefs = effectiveDetail.league.memberPreferences?.[currentUserId];
        const tz = isLiveAuthenticated
          ? (myPrefs?.timeZone ?? effectiveDetail.league.timezone)
          : typeof Intl !== "undefined"
            ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
            : "America/Los_Angeles";
        const resetHour = isLiveAuthenticated ? (myPrefs?.dayResetHour ?? 0) : 0;
        const safeWorkoutHour = Math.min(23, Math.max(12, resetHour + 1));
        const durationSec = Math.round(payload.workoutMinutes * 60);
        const clearDates =
          payload.clearManualWorkoutDates && payload.clearManualWorkoutDates.length > 0
            ? payload.clearManualWorkoutDates
            : [payload.localDate];
        await ingestDailyMetrics(token, {
          localDate: payload.localDate,
          source: "manual",
          steps: payload.steps,
          sleepMinutes: payload.sleepMinutes,
          zone2Minutes: payload.zone2Minutes,
          activeMinutes: payload.activeMinutes,
          ...(payload.vo2Max !== undefined ? { vo2Max: payload.vo2Max } : {}),
          ...(payload.restingHr !== undefined ? { restingHr: payload.restingHr } : {}),
          ...(durationSec > 0
            ? {
                workouts: [
                  {
                    externalId: `manual-${payload.localDate}`,
                    type: "Manual Activity",
                    startedAt: localDateTimeToUtcIso(payload.localDate, safeWorkoutHour, 0, 0, tz),
                    durationSec,
                  },
                ],
              }
            : { clearManualWorkoutDates: clearDates }),
        });
        if (isLiveAuthenticated) {
          await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
        } else {
          await loadPersonalMetricsWindow(token, tz);
        }
      } else {
        const next = applyDemoManualMetrics(demoState, payload);
        setDemoState(next);
      }
      setBannerSuccess(`Logged metrics for ${payload.localDate}. Box score & ledger updated.`);
      return true;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to submit metrics.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateWatchSync(weekNumber: number) {
    clearAlerts();
    setBusy(true);
    try {
      if (isLiveAuthenticated && session) {
        const token = await session.getToken();
        await simulateDemoLeague(token, activeLeagueId);
        await refreshLiveWorkspace(session, activeLeagueId, weekNumber, includeProvisional);
      } else {
        setDemoState(applyDemoWatchSim(demoState, weekNumber));
      }
      setBannerSuccess(`Synced simulated watch metrics into Week ${weekNumber}.`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Simulation failed.");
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
    setActiveLeagueId(leagueId);
    if (leagueId === "lg_demo" || !session) {
      setDemoOptIn(leagueId === "lg_demo" && session !== null);
      setSelectedWeek(3);
      return;
    }
    setDemoOptIn(false);
    setBusy(true);
    try {
      await refreshLiveWorkspace(session, leagueId, undefined, includeProvisional);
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
      const token = await session.getToken();
      const created = await createPrivateLeague(token, payload);
      setDemoOptIn(false);
      await refreshLiveWorkspace(session, created.league.leagueId, 1, includeProvisional);
      setActiveTab("matchup");
      setBannerSuccess(`Created private league "${created.league.name}".`);
      return true;
    } catch (err) {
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
      const token = await session.getToken();
      const fallbackName = session.displayName !== "Manager" ? session.displayName : undefined;
      const resolvedDisplayName = customDisplayName?.trim() || fallbackName;
      const joined = await joinPrivateLeague(token, inviteCode, resolvedDisplayName);
      setDemoOptIn(false);
      if (pendingJoinCode && pendingJoinCode === inviteCode.trim()) {
        dismissPendingInvite();
      }
      await refreshLiveWorkspace(session, joined.league.leagueId, undefined, includeProvisional);
      setActiveTab("matchup");
      setBannerSuccess(`Joined "${joined.league.name}".`);
      return true;
    } catch (err) {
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

  async function handleUpdateMemberPrefs(patch: MemberPreferencesPatch): Promise<boolean> {
    if (!session || !isLiveAuthenticated) {
      return false;
    }
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      await updateMemberSelfPreferences(token, activeLeagueId, patch);
      await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
      setBannerSuccess("Saved personal timezone and shift cutoff.");
      return true;
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : "Failed to update personal schedule preferences.",
      );
      return false;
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
      await refreshLiveWorkspace(session, undefined, undefined, includeProvisional);
      setActiveTab("matchup");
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
      await refreshLiveWorkspace(session, undefined, undefined, includeProvisional);
      setActiveTab("matchup");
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

  async function handleMintSyncToken(label: string) {
    if (!session) return;
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      const minted = await mintSyncToken(token, label);
      setFreshTokenSecret(minted.token);
      setLiveTokens((await listSyncTokens(token)).tokens);
      setBannerSuccess("Created personal Watch sync token.");
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to create sync token.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeSyncToken(tokenId: string) {
    if (!session) return;
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      await revokeSyncToken(token, tokenId);
      setFreshTokenSecret(null);
      setLiveTokens((await listSyncTokens(token)).tokens);
      setBannerSuccess("Revoked sync token.");
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to revoke sync token.");
    } finally {
      setBusy(false);
    }
  }

  async function handleTestSyncToken(syncToken: string): Promise<{
    ok: boolean;
    label?: string | undefined;
    checkedAt?: string | undefined;
    error?: string | undefined;
  }> {
    clearAlerts();
    setBusy(true);
    try {
      const result = await testIngestToken(syncToken.trim());
      let refreshedTokens = liveTokens;
      if (session) {
        const token = await session.getToken();
        refreshedTokens = (await listSyncTokens(token)).tokens;
        setLiveTokens(refreshedTokens);
      }
      const matchedLabel =
        refreshedTokens.find((t) => t.tokenId === result.tokenId)?.label ?? "Active Watch Token";
      setBannerSuccess(`Verified Watch sync token "${matchedLabel}". Automatic sync is connected.`);
      return { ok: true, label: matchedLabel, checkedAt: result.verifiedAt };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Watch sync token verification failed.";
      setBannerError(msg);
      return { ok: false, error: msg };
    } finally {
      setBusy(false);
    }
  }

  async function handleImportHealthBatches(batches: ParsedHealthImportBatch[]): Promise<boolean> {
    clearAlerts();
    setBusy(true);
    try {
      const saveLiveAccount = session !== null && (!demoOptIn || activeLeagueId !== "lg_demo");
      let totalSnapshots = 0;
      let totalWorkouts = 0;

      if (saveLiveAccount && session) {
        const token = await session.getToken();
        const myPrefs = effectiveDetail.league.memberPreferences?.[currentUserId];
        const tz = isLiveAuthenticated
          ? (myPrefs?.timeZone ?? effectiveDetail.league.timezone)
          : typeof Intl !== "undefined"
            ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
            : "America/Los_Angeles";
        for (const batch of batches) {
          const res = await ingestDailyMetrics(token, {
            source: batch.source,
            days: batch.days,
            ...(batch.workouts && batch.workouts.length > 0 ? { workouts: batch.workouts } : {}),
          });
          totalSnapshots += res.snapshotsUpserted;
          totalWorkouts += res.workoutsUpserted;
        }
        if (isLiveAuthenticated) {
          await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
        } else {
          await loadPersonalMetricsWindow(token, tz);
        }
      } else {
        let next = demoState;
        for (const batch of batches) {
          for (const d of batch.days) {
            const matchedWorkoutMin =
              batch.workouts
                ?.filter((w) => w.startedAt.startsWith(d.localDate))
                .reduce((acc, w) => acc + Math.round(w.durationSec / 60), 0) ??
              (d.workoutCount > 0 ? 30 : 0);
            next = applyDemoManualMetrics(next, {
              localDate: d.localDate,
              steps: d.steps,
              sleepMinutes: d.sleepMinutes,
              zone2Minutes: d.zone2Minutes,
              activeMinutes: d.activeMinutes,
              workoutMinutes: matchedWorkoutMin,
            });
            totalSnapshots += 1;
          }
          totalWorkouts += batch.workouts?.length ?? 0;
        }
        setDemoState(next);
      }
      setBannerSuccess(
        `Imported ${totalSnapshots} day snapshot(s) and ${totalWorkouts} workout(s).`,
      );
      return true;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to import Watch export.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleRefreshPersonalMetrics() {
    if (!session) {
      return;
    }
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      const myPrefs = effectiveDetail.league.memberPreferences?.[currentUserId];
      const tz = isLiveAuthenticated
        ? (myPrefs?.timeZone ?? effectiveDetail.league.timezone)
        : typeof Intl !== "undefined"
          ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
          : "America/Los_Angeles";
      await loadPersonalMetricsWindow(token, tz);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to refresh personal metrics.");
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

  async function handleStartOAuthConnect(provider: OAuthProvider): Promise<void> {
    if (!session) {
      void handleSignIn();
      return;
    }
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      const started = await startOAuthConnection(token, provider);
      if (isNativeApp()) {
        await openExternalUrl(started.authorizeUrl);
      } else if (typeof window !== "undefined") {
        const safeUrl = resolveSafeExternalUrl(started.authorizeUrl);
        if (!safeUrl) {
          throw new Error("Blocked unsafe authorization URL.");
        }
        window.location.assign(safeUrl);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : `Could not connect ${provider}.`);
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncOAuthProvider(provider: OAuthProvider): Promise<void> {
    if (!session) {
      return;
    }
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      const myPrefs = effectiveDetail.league.memberPreferences?.[currentUserId];
      const tz = isLiveAuthenticated
        ? (myPrefs?.timeZone ?? effectiveDetail.league.timezone)
        : typeof Intl !== "undefined"
          ? Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles"
          : "America/Los_Angeles";
      const synced = await syncOAuthProvider(token, provider, tz);
      if (isLiveAuthenticated) {
        await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
      } else {
        await Promise.all([loadOAuthState(token), loadPersonalMetricsWindow(token, tz)]);
      }
      const label = provider === "strava" ? "Strava" : "Fitbit";
      setBannerSuccess(
        `Synced ${label}: ${synced.snapshotsUpserted} day(s) and ${synced.workoutsUpserted} workout(s).`,
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : `Failed to sync ${provider}.`);
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnectOAuthProvider(provider: OAuthProvider): Promise<void> {
    if (!session) {
      return;
    }
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      await disconnectOAuthProvider(token, provider);
      await loadOAuthState(token);
      setBannerSuccess(`Disconnected ${provider === "strava" ? "Strava" : "Fitbit"}.`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : `Failed to disconnect ${provider}.`);
    } finally {
      setBusy(false);
    }
  }

  async function handlePurgeAllData(): Promise<boolean> {
    if (!session) {
      return false;
    }
    clearAlerts();
    nativeSyncEpochRef.current += 1;
    nativeSyncInFlightRef.current = false;
    setBusy(true);
    try {
      const token = await session.getToken();
      await purgeAllMyHealthData(token);
      await clearAllNativeWatchPrefs().catch(() => undefined);
      setNativeWatchState((prev) => ({
        ...prev,
        connected: false,
        lastSyncedAt: null,
        permissionDenied: false,
        syncing: false,
      }));
      setPersonalMetrics([]);
      setPersonalWorkouts([]);
      setLiveTokens([]);
      setFreshTokenSecret(null);
      setOauthConnections([]);
      setMetricsRange(null);
      if (isLiveAuthenticated) {
        await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
      }
      setBannerSuccess(
        "All personal health data, watch links, and sync tokens have been permanently deleted.",
      );
      return true;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to purge health data.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function handleResetDemo() {
    clearAlerts();
    setDemoState(resetDemoState());
    setSelectedWeek(3);
    setBannerSuccess("Reset demo league to initial baseline.");
  }

  const showZeroLeagueLaunchpad =
    session !== null && !workspaceLoading && liveLeagues.length === 0 && !demoOptIn;
  const brandSubText = workspaceLoading
    ? "Loading leagues..."
    : showZeroLeagueLaunchpad
      ? "No league joined yet"
      : effectiveDetail.league.name;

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
            {TABS.map((t) => (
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
            {!isLiveAuthenticated && !showZeroLeagueLaunchpad ? (
              <button type="button" className="btn btn-dark btn-sm" onClick={handleResetDemo}>
                <RotateCcw size={14} aria-hidden="true" />
                Reset Demo
              </button>
            ) : null}

            {session ? (
              <button
                type="button"
                className="btn btn-dark btn-sm"
                onClick={() => void handleSignOut()}
              >
                <LogOut size={14} aria-hidden="true" />
                Sign Out
              </button>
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

      {!isLiveAuthenticated && !showZeroLeagueLaunchpad ? (
        <div className="demo-strip">
          <div className="demo-strip-inner">
            <span className="stamp-demo">DEMO</span>
            <span>
              Interactive 16-week sandbox ·{" "}
              {session
                ? "Exploring the Demo League."
                : "Sign in with Google above to save private leagues and sync Watch data."}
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

      {!showZeroLeagueLaunchpad ? (
        <ScoreboardTicker
          selectedWeek={selectedWeek}
          totalWeeks={effectiveDetail.league.totalWeeks}
          matchupsData={effectiveMatchups}
          memberProfiles={effectiveDetail.league.memberProfiles}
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
                      {session ? (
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
                            Accept Invite & Join League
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

        {showZeroLeagueLaunchpad && (activeTab === "matchup" || activeTab === "standings") ? (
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
                  Connect your Apple Watch, Garmin, or Pixel Watch now — or explore the interactive
                  sandbox first.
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

        {activeTab === "matchup" &&
        !showZeroLeagueLaunchpad &&
        session !== null &&
        !workspaceLoading &&
        !watchBannerDismissed &&
        !(
          nativeWatchState.connected ||
          oauthConnections.length > 0 ||
          liveTokens.some((t) => Boolean(t.lastUsedAt)) ||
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
                  Apple Watch, Garmin, or Pixel Watch — automatic daily points.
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

        {activeTab === "matchup" && !showZeroLeagueLaunchpad ? (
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
            chatMessages={isLiveAuthenticated ? liveChatMessages : getDemoMessages(demoState)}
            chatLoading={chatLoading}
            chatWeekFilter={chatWeekFilter}
            onChangeChatWeekFilter={setChatWeekFilter}
            onRefreshChat={handleRefreshChat}
            onPostChatMessage={handlePostChatMessage}
            onToggleChatReaction={handleToggleChatReaction}
            onDeleteChatMessage={handleDeleteChatMessage}
            busy={busy}
          />
        ) : null}

        {activeTab === "ally-sync" ? (
          <AllyAndSyncView
            key={`${sessionUid ?? "demo"}:${activeLeagueId}`}
            detail={effectiveDetail}
            matchupsData={effectiveMatchups}
            selectedWeek={selectedWeek}
            currentUserId={currentUserId}
            isDemoSession={!session}
            isSignedInAccount={session !== null}
            inZeroLeagueLaunchpad={showZeroLeagueLaunchpad}
            savedAllyPicksByWeek={savedAllyPicksByWeek}
            playoffMatchups={effectiveStandings.playoffBracket?.matchups}
            onLoadWeekPicks={handleLoadWeekPicks}
            tokens={liveTokens}
            freshTokenSecret={freshTokenSecret}
            oauthAvailable={oauthAvailable}
            oauthConnections={oauthConnections}
            appleShortcutUrl={serverConfig?.features.appleShortcutUrl ?? null}
            mobileApps={serverConfig?.features.mobileApps}
            nativeWatchState={nativeWatchState}
            onConnectNativeWatch={handleConnectNativeWatch}
            onSyncNativeWatch={handleSyncNativeWatch}
            onDisconnectNativeWatch={handleDisconnectNativeWatch}
            onOpenNativeHealthSettings={handleOpenNativeHealthSettings}
            personalMetrics={personalMetrics}
            personalWorkouts={personalWorkouts}
            metricsRange={metricsRange}
            onRefreshPersonalMetrics={handleRefreshPersonalMetrics}
            onJumpToLeaguesTab={() => setActiveTab("leagues")}
            onOpenPrivacyModal={() => setPrivacyModalOpen(true)}
            onStartOAuthConnect={handleStartOAuthConnect}
            onSyncOAuthProvider={handleSyncOAuthProvider}
            onDisconnectOAuthProvider={handleDisconnectOAuthProvider}
            onSaveAllyPick={handleSaveAllyPick}
            onSubmitManualMetrics={handleSubmitManualMetrics}
            onSimulateWatchSync={handleSimulateWatchSync}
            onMintSyncToken={handleMintSyncToken}
            onRevokeSyncToken={handleRevokeSyncToken}
            onTestSyncToken={handleTestSyncToken}
            onImportHealthBatches={handleImportHealthBatches}
            onRequireSignIn={() => void handleSignIn()}
            busy={busy}
          />
        ) : null}

        {activeTab === "standings" && !showZeroLeagueLaunchpad ? (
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
            invites={liveInvites}
            freshInviteCode={freshInviteCode}
            currentUserId={currentUserId}
            isDemoSession={!session}
            onSelectLeague={(id) => void handleSelectLeague(id)}
            onCreateLeague={handleCreateLeague}
            onJoinByCode={handleJoinByCode}
            onMintInvite={handleMintInvite}
            onRevokeInvite={handleRevokeInvite}
            onPublishRuleset={handlePublishRuleset}
            onUpdateMyTeamName={handleUpdateMyTeamName}
            onUpdateMemberPrefs={handleUpdateMemberPrefs}
            onUpdateLeagueSettings={handleUpdateLeagueSettings}
            onDropMember={handleDropMember}
            onLockSchedule={handleLockSchedule}
            onLeaveLeague={handleLeaveLeague}
            onDeleteLeague={handleDeleteLeague}
            onRequireSignIn={() => void handleSignIn()}
            busy={busy}
          />
        ) : null}
      </main>

      <footer className="app-footer">
        <div className="app-footer-inner">
          <span className="small muted">
            Fantasy Fitness · Private wearable matchups · Only aggregated weekly points are shared
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setPrivacyModalOpen(true)}
          >
            <Shield size={14} aria-hidden="true" />
            Privacy &amp; Data Control
          </button>
        </div>
      </footer>

      <nav className="mobile-bottom-nav" aria-label="Mobile bottom navigation">
        {TABS.map((t) => {
          const Icon =
            t.id === "matchup"
              ? Trophy
              : t.id === "ally-sync"
                ? Watch
                : t.id === "standings"
                  ? Award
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
    </div>
  );
}
