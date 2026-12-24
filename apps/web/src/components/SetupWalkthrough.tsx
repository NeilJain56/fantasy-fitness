import {
  Activity,
  CheckCircle2,
  ChevronLeft,
  HeartPulse,
  type LucideIcon,
  RefreshCw,
  Trophy,
  Watch,
} from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { NativePlatformName, WatchBrandId } from "../lib/native-platform.js";
import type { SyncVerificationStatus } from "../lib/types.js";
import {
  nextWalkthroughStep,
  previousWalkthroughStep,
  WALKTHROUGH_STEPS,
  type WalkthroughStep,
} from "../lib/walkthrough.js";
import {
  connectButtonLabel,
  healthHubName,
  isBrandComingSoon,
  isBrandPlatformMismatch,
  watchBrandName,
  watchBrandsFor,
  watchSetupTip,
} from "../lib/watch-brands.js";

export interface SetupWalkthroughProps {
  platform: NativePlatformName;
  selectedBrand: WatchBrandId;
  onSelectBrand: (brand: WatchBrandId) => void;
  nativeWatchState?:
    | {
        connected: boolean;
        permissionDenied: boolean;
        availabilityReason: string | null;
        syncing: boolean;
      }
    | undefined;
  syncStatus: SyncVerificationStatus | null;
  /** Native health permission + first ingest (same handler as Settings). */
  onConnect: () => Promise<void>;
  /** Data pull check (same handler as Settings). */
  onCheckDataPull: () => Promise<void>;
  /** Skip / close (`skipped`) or Go to Leagues on the last step (`completed`). */
  onFinish: (reason: "skipped" | "completed") => void;
  busy?: boolean | undefined;
  /** Latest error from the connect / check handlers, shown as one line. */
  errorMessage?: string | null | undefined;
  /** Starting step (tests). */
  initialStep?: WalkthroughStep | undefined;
}

const STEP_LABELS: Record<WalkthroughStep, string> = {
  welcome: "Welcome",
  watch: "Choose your watch",
  connect: "Connect",
  done: "All set",
};

function brandIcon(id: WatchBrandId): LucideIcon {
  if (id === "garmin") return Activity;
  if (id === "whoop") return HeartPulse;
  return Watch;
}

/**
 * Full-screen, skippable setup walkthrough shown once after sign-in in the app
 * (docs/specs/mobile-walkthrough-and-modern-ui.md): one idea per screen, step dots, a primary
 * button at the bottom, and Skip at the top right on every screen.
 */
export function SetupWalkthrough({
  platform,
  selectedBrand,
  onSelectBrand,
  nativeWatchState,
  syncStatus,
  onConnect,
  onCheckDataPull,
  onFinish,
  busy = false,
  errorMessage = null,
  initialStep = "welcome",
}: SetupWalkthroughProps) {
  const [step, setStep] = useState<WalkthroughStep>(initialStep);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const stepIndex = WALKTHROUGH_STEPS.indexOf(step);
  const connected = Boolean(nativeWatchState?.connected) || Boolean(syncStatus?.verified);
  const working = busy || Boolean(nativeWatchState?.syncing);
  const mismatch = isBrandPlatformMismatch(selectedBrand, platform);
  const hub = healthHubName(platform);

  useEffect(() => {
    // Move focus to each new screen's heading so screen readers announce it.
    if (stepIndex > 0) headingRef.current?.focus();
  }, [stepIndex]);

  function goNext() {
    setStep((s) => nextWalkthroughStep(s));
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      onFinish("skipped");
    }
  }

  let primary: { label: string; onClick: () => void; disabled?: boolean };
  if (step === "welcome") {
    primary = { label: "Get started", onClick: goNext };
  } else if (step === "watch") {
    primary = { label: "Continue", onClick: goNext };
  } else if (step === "connect") {
    primary = connected
      ? { label: "Continue", onClick: goNext }
      : mismatch
        ? { label: "Continue", onClick: goNext }
        : {
            label: working ? "Connecting..." : connectButtonLabel(platform),
            onClick: () => void onConnect(),
            disabled: working,
          };
  } else {
    primary = { label: "Go to Leagues", onClick: () => onFinish("completed") };
  }

  const pullVerified = Boolean(syncStatus?.verified);

  return (
    <div
      className="walkthrough"
      role="dialog"
      aria-modal="true"
      aria-labelledby="walkthrough-title"
      onKeyDown={handleKeyDown}
    >
      <div className="walkthrough-topbar">
        {stepIndex > 0 && step !== "done" ? (
          <button
            type="button"
            className="walkthrough-icon-btn"
            aria-label="Back"
            onClick={() => setStep((s) => previousWalkthroughStep(s))}
          >
            <ChevronLeft size={22} aria-hidden="true" />
          </button>
        ) : (
          <span className="walkthrough-topbar-spacer" aria-hidden="true" />
        )}
        <button
          type="button"
          className="walkthrough-skip"
          data-testid="walkthrough-skip"
          onClick={() => onFinish("skipped")}
        >
          Skip
        </button>
      </div>

      <div className="walkthrough-body" data-step={step}>
        {step === "welcome" ? (
          <>
            <div className="walkthrough-hero" aria-hidden="true">
              <svg width="72" height="72" viewBox="0 0 64 64" fill="none" aria-hidden="true">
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
            <h1 id="walkthrough-title" className="walkthrough-title" tabIndex={-1}>
              Welcome to Scrimmage
            </h1>
            <p className="walkthrough-text">Your daily activity scores points against friends.</p>
          </>
        ) : null}

        {step === "watch" ? (
          <>
            <h1 id="walkthrough-title" ref={headingRef} className="walkthrough-title" tabIndex={-1}>
              Which watch do you use?
            </h1>
            <div className="walkthrough-tiles" role="radiogroup" aria-label="Your watch">
              {watchBrandsFor(platform).map((b) => {
                const Icon = brandIcon(b.id);
                const selected = b.id === selectedBrand;
                const soon = isBrandComingSoon(b.id, platform);
                return (
                  // biome-ignore lint/a11y/useSemanticElements: big tappable tiles act as a radio group.
                  <button
                    key={b.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-disabled={soon || undefined}
                    disabled={soon}
                    className={`walkthrough-tile${selected ? " is-selected" : ""}${soon ? " is-coming-soon" : ""}`}
                    onClick={() => onSelectBrand(b.id)}
                  >
                    <Icon size={30} aria-hidden="true" className="walkthrough-tile-icon" />
                    <span>{b.name}</span>
                    {soon ? <span className="brand-coming-soon">Coming soon</span> : null}
                    {selected ? (
                      <CheckCircle2
                        size={18}
                        aria-hidden="true"
                        className="walkthrough-tile-check"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </>
        ) : null}

        {step === "connect" ? (
          <>
            <div className={`walkthrough-hero${connected ? " is-done" : ""}`} aria-hidden="true">
              {connected ? <CheckCircle2 size={48} /> : <HeartPulse size={48} />}
            </div>
            <h1 id="walkthrough-title" ref={headingRef} className="walkthrough-title" tabIndex={-1}>
              {connected ? `${hub} connected` : `Connect ${hub}`}
            </h1>
            <p className="walkthrough-text">
              {connected
                ? `${watchBrandName(selectedBrand)} data syncs automatically through the day.`
                : watchSetupTip(selectedBrand, platform)}
            </p>
            {connected && pullVerified ? (
              <p className="walkthrough-verified" role="status">
                <CheckCircle2 size={18} aria-hidden="true" />
                Data verified
              </p>
            ) : null}
            {connected && !pullVerified ? (
              <button
                type="button"
                className="walkthrough-link"
                disabled={working}
                onClick={() => void onCheckDataPull()}
              >
                <RefreshCw size={14} aria-hidden="true" />
                {working ? "Checking..." : "Check data pull"}
              </button>
            ) : null}
            {nativeWatchState?.permissionDenied ? (
              <p className="walkthrough-error" role="alert">
                Permission was not granted. You can allow it later in Settings.
              </p>
            ) : nativeWatchState?.availabilityReason ? (
              <p className="walkthrough-error" role="alert">
                {nativeWatchState.availabilityReason}
              </p>
            ) : errorMessage ? (
              <p className="walkthrough-error" role="alert">
                {errorMessage}
              </p>
            ) : null}
          </>
        ) : null}

        {step === "done" ? (
          <>
            <div className="walkthrough-hero is-done" aria-hidden="true">
              <Trophy size={48} />
            </div>
            <h1 id="walkthrough-title" ref={headingRef} className="walkthrough-title" tabIndex={-1}>
              You&apos;re all set
            </h1>
            <p className="walkthrough-text">
              {connected ? "Create or join a league to start." : "Connect anytime in Settings."}
            </p>
            {pullVerified ? (
              <p className="walkthrough-verified" role="status">
                <CheckCircle2 size={18} aria-hidden="true" />
                Data verified
              </p>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="walkthrough-footer">
        <ol className="walkthrough-dots" aria-label={`Step ${stepIndex + 1} of 4`}>
          {WALKTHROUGH_STEPS.map((s, i) => (
            <li
              key={s}
              className={i === stepIndex ? "is-active" : undefined}
              aria-current={i === stepIndex ? "step" : undefined}
            >
              <span className="sr-only">{STEP_LABELS[s]}</span>
            </li>
          ))}
        </ol>
        <button
          type="button"
          className="btn btn-primary walkthrough-primary"
          disabled={primary.disabled}
          onClick={primary.onClick}
        >
          {primary.label}
        </button>
      </div>
    </div>
  );
}
