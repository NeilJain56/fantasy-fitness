import {
  localDateTimeToUtcIso,
  type MetricCategory,
  type ScoringRuleset,
} from "@fantasy-fitness/scoring-engine";
import { onAuthStateChanged } from "firebase/auth";
import { Award, LogIn, LogOut, RotateCcw, Shield, Trophy, Watch } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AllyAndSyncView } from "./components/AllyAndSyncView.js";
import { LeaguesView } from "./components/LeaguesView.js";
import { MatchupView } from "./components/MatchupView.js";
import { ScoreboardTicker } from "./components/ScoreboardTicker.js";
import { StandingsView } from "./components/StandingsView.js";
import {
  createPrivateLeague,
  fetchLeagueDetail,
  fetchPublicConfig,
  fetchStandings,
  fetchWeekMatchups,
  ingestDailyMetrics,
  joinPrivateLeague,
  listInvites,
  listMyLeagues,
  listSyncTokens,
  mintInvite,
  mintSyncToken,
  publishNextRuleset,
  revokeInvite,
  revokeSyncToken,
  saveAllyPick,
  simulateDemoLeague,
  triggerIrPass,
} from "./lib/api.js";
import {
  applyDemoIrPass,
  applyDemoManualMetrics,
  applyDemoWatchSim,
  DEMO_USER_ID,
  type DemoState,
  getDemoLeagueDetail,
  getDemoMatchups,
  getDemoStandings,
  loadDemoState,
  publishDemoRuleset,
  resetDemoState,
  saveDemoAllyPick,
} from "./lib/demo-engine.js";
import {
  type AuthSession,
  formatAuthErrorWithFallback,
  getFirebaseAuth,
  signInWithGooglePopup,
  signOutGoogle,
} from "./lib/firebase.js";
import type {
  AppTab,
  IngestTokenSummary,
  InviteSummary,
  LeagueDetailResponse,
  LeagueRecord,
  MatchupsResponse,
  PublicServerConfig,
  StandingsResponse,
} from "./lib/types.js";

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
  const [activeTab, setActiveTab] = useState<AppTab>("matchup");
  const [serverConfig, setServerConfig] = useState<PublicServerConfig | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [demoState, setDemoState] = useState<DemoState>(() => loadDemoState());

  const [selectedWeek, setSelectedWeek] = useState<number>(3);
  const [includeProvisional, setIncludeProvisional] = useState<boolean>(false);

  const [liveLeagues, setLiveLeagues] = useState<LeagueRecord[]>([]);
  const [activeLeagueId, setActiveLeagueId] = useState<string>("lg_demo");
  const [liveDetail, setLiveDetail] = useState<LeagueDetailResponse | null>(null);
  const [liveMatchups, setLiveMatchups] = useState<MatchupsResponse | null>(null);
  const [liveStandings, setLiveStandings] = useState<StandingsResponse | null>(null);
  const [liveInvites, setLiveInvites] = useState<InviteSummary[]>([]);
  const [liveTokens, setLiveTokens] = useState<IngestTokenSummary[]>([]);
  const [liveAllyPicks, setLiveAllyPicks] = useState<
    Record<string, { targetUserId: string; metricCategory: MetricCategory }>
  >({});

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

  useEffect(() => {
    let active = true;
    let unsubscribeAuth: (() => void) | undefined;
    void fetchPublicConfig()
      .then((cfg) => {
        if (!active) return;
        setServerConfig(cfg);
        if (cfg.authEnabled && cfg.firebase) {
          const auth = getFirebaseAuth(cfg.firebase);
          unsubscribeAuth = onAuthStateChanged(auth, (fbUser) => {
            if (!active) return;
            if (!fbUser) {
              setSession(null);
              return;
            }
            setSession({
              uid: fbUser.uid,
              displayName: fbUser.displayName?.trim() || "Manager",
              getToken: (forceRefresh?: boolean) => fbUser.getIdToken(forceRefresh),
            });
          });
        }
      })
      .catch(() => {
        if (active) {
          setServerConfig({
            authEnabled: false,
            firebase: null,
            features: { demoMode: true, appleWatchShortcuts: true },
          });
        }
      });
    return () => {
      active = false;
      unsubscribeAuth?.();
    };
  }, []);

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
      ]);
      setLiveLeagues(leaguesRes.leagues);
      setLiveTokens(tokensRes.tokens);

      const chosenId = targetLeagueId ?? leaguesRes.leagues[0]?.leagueId;
      if (!chosenId) {
        setLiveDetail(null);
        setLiveMatchups(null);
        setLiveStandings(null);
        setLiveInvites([]);
        setActiveLeagueId("lg_demo");
        return;
      }

      setActiveLeagueId(chosenId);
      const detail = await fetchLeagueDetail(token, chosenId);
      setLiveDetail(detail);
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
      ]);
      setLiveMatchups(matchups);
      setLiveStandings(standings);
      recordMatchupPick(chosenId, wk, currentSession.uid, matchups);
      if (openMatchups && openWk !== undefined) {
        recordMatchupPick(chosenId, openWk, currentSession.uid, openMatchups);
      }

      if (detail.league.commissionerUid === currentSession.uid) {
        const inv = await listInvites(token, chosenId);
        setLiveInvites(inv.invites);
      } else {
        setLiveInvites([]);
      }
    },
    [recordMatchupPick],
  );

  const sessionUid = session?.uid ?? null;
  useEffect(() => {
    if (!sessionUid || !sessionRef.current) {
      setActiveLeagueId("lg_demo");
      setSelectedWeek(3);
      setLiveLeagues([]);
      setLiveDetail(null);
      setLiveMatchups(null);
      setLiveStandings(null);
      setLiveInvites([]);
      setLiveTokens([]);
      setLiveAllyPicks({});
      setFreshTokenSecret(null);
      setFreshInviteCode(null);
      return;
    }
    setFreshTokenSecret(null);
    setFreshInviteCode(null);
    void refreshLiveWorkspace(sessionRef.current).catch((err: unknown) => {
      setBannerError(err instanceof Error ? err.message : "Failed to load leagues.");
    });
  }, [sessionUid, refreshLiveWorkspace]);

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
      const nextSession = await signInWithGooglePopup(serverConfig.firebase);
      setSession(nextSession);
      setBannerSuccess(`Signed in as ${nextSession.displayName}.`);
    } catch (err) {
      const formatted = formatAuthErrorWithFallback(err);
      setBannerError(formatted.message);
      setAuthFallbackUrl(formatted.standaloneUrl);
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    clearAlerts();
    if (serverConfig?.firebase) {
      await signOutGoogle(serverConfig.firebase);
    }
    setSession(null);
    setActiveLeagueId("lg_demo");
    setSelectedWeek(3);
    setLiveAllyPicks({});
    setFreshTokenSecret(null);
    setFreshInviteCode(null);
    setBannerSuccess("Signed out. Switched back to Interactive Demo Mode.");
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
  }) {
    clearAlerts();
    setBusy(true);
    try {
      if (isLiveAuthenticated && session) {
        const token = await session.getToken();
        const durationSec = Math.round(payload.workoutMinutes * 60);
        await ingestDailyMetrics(token, {
          localDate: payload.localDate,
          source: "manual",
          steps: payload.steps,
          sleepMinutes: payload.sleepMinutes,
          zone2Minutes: payload.zone2Minutes,
          activeMinutes: payload.activeMinutes,
          ...(durationSec > 0
            ? {
                workouts: [
                  {
                    externalId: `manual-${payload.localDate}`,
                    type: "Manual Activity",
                    startedAt: localDateTimeToUtcIso(
                      payload.localDate,
                      12,
                      0,
                      0,
                      effectiveDetail.league.timezone,
                    ),
                    durationSec,
                  },
                ],
              }
            : {}),
        });
        await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
      } else {
        const next = applyDemoManualMetrics(demoState, payload);
        setDemoState(next);
      }
      setBannerSuccess(`Logged manual metrics for ${payload.localDate}. Box score updated.`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to save metrics.");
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

  async function handleTriggerIrPass(weekNumber: number) {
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
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Unable to apply IR Pass.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSelectLeague(leagueId: string) {
    clearAlerts();
    setFreshInviteCode(null);
    setActiveLeagueId(leagueId);
    if (leagueId === "lg_demo" || !session) {
      setSelectedWeek(3);
      return;
    }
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
    totalWeeks: number;
    regularSeasonWeeks: number;
    statCorrectionHours: number;
    irPassesPerSeason: number;
    useLeagueMedian: boolean;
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

  async function handleJoinByCode(inviteCode: string): Promise<boolean> {
    if (!session) {
      void handleSignIn();
      return false;
    }
    clearAlerts();
    setBusy(true);
    try {
      const token = await session.getToken();
      const joined = await joinPrivateLeague(
        token,
        inviteCode,
        session.displayName !== "Manager" ? session.displayName : undefined,
      );
      await refreshLiveWorkspace(session, joined.league.leagueId, undefined, includeProvisional);
      setBannerSuccess(`Joined "${joined.league.name}".`);
      return true;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Invite code invalid or expired.");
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

  async function handlePublishRuleset(effectiveFromWeek: number, patch: Partial<ScoringRuleset>) {
    clearAlerts();
    setBusy(true);
    try {
      if (isLiveAuthenticated && session) {
        const token = await session.getToken();
        await publishNextRuleset(token, activeLeagueId, { effectiveFromWeek, ruleset: patch });
        await refreshLiveWorkspace(session, activeLeagueId, selectedWeek, includeProvisional);
      } else {
        setDemoState(publishDemoRuleset(demoState, effectiveFromWeek, patch));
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
      setBannerSuccess("Created personal Apple Watch sync token.");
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

  function handleResetDemo() {
    clearAlerts();
    setDemoState(resetDemoState());
    setSelectedWeek(3);
    setBannerSuccess("Reset demo league to initial baseline.");
  }

  return (
    <div className="app-shell">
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
              <p className="brand-sub">{effectiveDetail.league.name}</p>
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

          <div className="header-actions">
            {!isLiveAuthenticated ? (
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
              <button
                type="button"
                className="btn btn-red btn-sm"
                disabled={busy}
                onClick={() => void handleSignIn()}
              >
                <LogIn size={14} aria-hidden="true" />
                Sign In with Google
              </button>
            )}
          </div>
        </div>

        {!isLiveAuthenticated ? (
          <div className="demo-strip">
            <div className="demo-strip-inner">
              <span className="stamp-demo">DEMO</span>
              <span>
                Interactive 16-week sandbox · Sign in with Google above to save private leagues and
                sync Watch data.
              </span>
            </div>
          </div>
        ) : null}
      </header>

      <ScoreboardTicker
        selectedWeek={selectedWeek}
        totalWeeks={effectiveDetail.league.totalWeeks}
        matchupsData={effectiveMatchups}
        memberProfiles={effectiveDetail.league.memberProfiles}
        currentUserId={currentUserId}
        onSelectWeek={(w) => void handleSelectWeek(w)}
        onJumpToMatchup={() => setActiveTab("matchup")}
      />

      <main className="main-container">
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

        {activeTab === "matchup" ? (
          <MatchupView
            detail={effectiveDetail}
            matchupsData={effectiveMatchups}
            standingsData={effectiveStandings}
            selectedWeek={selectedWeek}
            onSelectWeek={(w) => void handleSelectWeek(w)}
            currentUserId={currentUserId}
            onTriggerIrPass={handleTriggerIrPass}
            onJumpToAllyTab={() => setActiveTab("ally-sync")}
            busy={busy}
          />
        ) : null}

        {activeTab === "ally-sync" ? (
          <AllyAndSyncView
            key={activeLeagueId}
            detail={effectiveDetail}
            matchupsData={effectiveMatchups}
            selectedWeek={selectedWeek}
            currentUserId={currentUserId}
            isDemoSession={!session}
            savedAllyPicksByWeek={savedAllyPicksByWeek}
            playoffMatchups={effectiveStandings.playoffBracket?.matchups}
            onLoadWeekPicks={handleLoadWeekPicks}
            tokens={liveTokens}
            freshTokenSecret={freshTokenSecret}
            onSaveAllyPick={handleSaveAllyPick}
            onSubmitManualMetrics={handleSubmitManualMetrics}
            onSimulateWatchSync={handleSimulateWatchSync}
            onMintSyncToken={handleMintSyncToken}
            onRevokeSyncToken={handleRevokeSyncToken}
            onRequireSignIn={() => void handleSignIn()}
            busy={busy}
          />
        ) : null}

        {activeTab === "standings" ? (
          <StandingsView
            standingsData={effectiveStandings}
            includeProvisional={includeProvisional}
            onToggleProvisional={(next) => void handleToggleProvisional(next)}
            currentUserId={currentUserId}
            useLeagueMedian={effectiveDetail.league.useLeagueMedian}
          />
        ) : null}

        {activeTab === "leagues" ? (
          <LeaguesView
            key={activeLeagueId}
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
            onRequireSignIn={() => void handleSignIn()}
            busy={busy}
          />
        ) : null}
      </main>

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
    </div>
  );
}
