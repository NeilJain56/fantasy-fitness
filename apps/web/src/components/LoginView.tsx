import { Check, Copy, Ticket } from "lucide-react";
import { type MouseEvent, type ReactNode, useState } from "react";
import { formatCalendarDate, isInAppWebView } from "../lib/mvp-helpers.js";
import {
  getNativePlatform,
  isNativeApp,
  type NativePlatformName,
  openExternalUrl,
} from "../lib/native-platform.js";
import type { InvitePreviewResponse } from "../lib/types.js";
import { MobileAppCallout } from "./MobileAppCallout.js";

export interface LoginViewProps {
  busy: boolean;
  bannerError: string | null;
  authFallbackUrl: string | null;
  bannerSuccess: string | null;
  pendingJoinCode: string | null;
  invitePreview: InvitePreviewResponse | null;
  invitePreviewLoading: boolean;
  mobileApps?:
    | {
        iosAppUrl: string | null;
        androidAppUrl: string | null;
      }
    | undefined;
  onDismissPendingInvite: () => void;
  onSignInGoogle: () => void;
  onSignInApple: () => void;
  onOpenPrivacyModal: () => void;
  /** Optional overrides used for deterministic SSR tests. */
  isNativeOverride?: boolean | undefined;
  platformOverride?: NativePlatformName | undefined;
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

function AppleMark() {
  return (
    <svg width="16" height="18" viewBox="0 0 384 512" aria-hidden="true" fill="currentColor">
      <path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z" />
    </svg>
  );
}

export function LoginView({
  busy,
  bannerError,
  authFallbackUrl,
  bannerSuccess,
  pendingJoinCode,
  invitePreview,
  invitePreviewLoading,
  mobileApps,
  onDismissPendingInvite,
  onSignInGoogle,
  onSignInApple,
  onOpenPrivacyModal,
  isNativeOverride,
  platformOverride,
}: LoginViewProps) {
  const [webViewCopied, setWebViewCopied] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const native = isNativeOverride ?? isNativeApp();
  const platform = platformOverride ?? getNativePlatform();
  const showIosApple = native && platform === "ios";
  const showWebViewHint =
    typeof navigator !== "undefined" && isInAppWebView(navigator.userAgent, native);

  function handleCopyInviteCode() {
    if (!pendingJoinCode) return;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(pendingJoinCode).catch(() => undefined);
    }
    setInviteCopied(true);
    setTimeout(() => setInviteCopied(false), 2000);
  }

  return (
    <div className="auth-gate-shell">
      <main className="auth-gate-main">
        <div className="auth-gate-card">
          <div className="auth-gate-header">
            <svg width="44" height="44" viewBox="0 0 64 64" fill="none" aria-hidden="true">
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
            {!native ? <span className="stamp stamp-navy">WEB SCOREBOARD</span> : null}
            <h1 className="auth-title">Sign in</h1>
            <p className="auth-subtitle">
              {native
                ? "to continue to Scrimmage"
                : "Already set up in the mobile app? Sign in to view your leagues and live matchups."}
            </p>
          </div>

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
                  Open in Browser
                </a>
              ) : null}
            </div>
          ) : null}

          {bannerSuccess ? (
            <div className="alert-banner alert-success" role="status">
              <span>{bannerSuccess}</span>
            </div>
          ) : null}

          {showWebViewHint ? (
            <div className="webview-banner" role="note">
              <span className="small">Google Sign-In works best in Safari or Chrome.</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  if (typeof window !== "undefined") {
                    void navigator.clipboard
                      ?.writeText(window.location.href)
                      .catch(() => undefined);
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
                {webViewCopied ? "Copied" : "Copy Link"}
              </button>
            </div>
          ) : null}

          {pendingJoinCode ? (
            <section className="auth-invite-box" aria-label="League invite">
              <div className="auth-invite-bar">
                <span className="auth-invite-label">
                  <Ticket size={14} aria-hidden="true" />
                  League Invite
                </span>
                <button
                  type="button"
                  className="btn btn-dark btn-sm"
                  onClick={onDismissPendingInvite}
                >
                  Dismiss
                </button>
              </div>
              <div className="auth-invite-body">
                {invitePreviewLoading ? (
                  <p className="muted small" style={{ margin: 0 }}>
                    Checking invite...
                  </p>
                ) : invitePreview?.valid ? (
                  <>
                    <div className="auth-invite-top">
                      <div>
                        <h2 className="auth-invite-name">
                          {invitePreview.leagueName ?? "Private Scrimmage League"}
                        </h2>
                        {invitePreview.commissionerName ? (
                          <p className="muted small" style={{ margin: "2px 0 0" }}>
                            Commissioner: {invitePreview.commissionerName}
                          </p>
                        ) : null}
                      </div>
                      <span className="stamp stamp-navy tabular">
                        {invitePreview.memberCount ?? 1}/{invitePreview.maxMembers ?? 12} Joined
                      </span>
                    </div>
                    <div className="auth-invite-meta small muted tabular">
                      <span>{invitePreview.totalWeeks ?? 16} weeks</span>
                      <span>
                        Kickoff{" "}
                        {invitePreview.seasonStartDate
                          ? formatCalendarDate(invitePreview.seasonStartDate)
                          : "next Monday"}
                      </span>
                    </div>
                  </>
                ) : (
                  <p className="muted small" style={{ margin: 0 }}>
                    {invitePreview?.message ?? "This invite is invalid or has expired."}
                  </p>
                )}
                {!native ? (
                  <div className="auth-invite-copy-wrap">
                    <div className="mobile-app-invite-row">
                      <span className="small">
                        Code: <code className="tabular">{pendingJoinCode}</code>
                      </span>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm mobile-app-callout-btn"
                        onClick={handleCopyInviteCode}
                      >
                        {inviteCopied ? (
                          <Check size={13} aria-hidden="true" />
                        ) : (
                          <Copy size={13} aria-hidden="true" />
                        )}
                        {inviteCopied ? "Copied Code" : "Copy Invite Code"}
                      </button>
                    </div>
                    <p className="small muted" style={{ margin: 0 }}>
                      New player? Copy this invite code and download the mobile app below to connect
                      your watch and join.
                    </p>
                  </div>
                ) : null}
              </div>
            </section>
          ) : null}

          <div className="auth-cta-stack">
            <button
              type="button"
              className="auth-provider-btn auth-provider-google"
              disabled={busy}
              onClick={onSignInGoogle}
            >
              <GoogleMark />
              <span>{busy ? "Signing in..." : "Continue with Google"}</span>
            </button>
            {showIosApple ? (
              <button
                type="button"
                className="auth-provider-btn auth-provider-apple"
                disabled={busy}
                onClick={onSignInApple}
              >
                <AppleMark />
                <span>Continue with Apple</span>
              </button>
            ) : null}
          </div>

          {!native ? (
            <MobileAppCallout
              compact
              heading="New to Scrimmage? Get the mobile app"
              body="Create your account, connect Apple Watch, Garmin, or WHOOP, and join or start leagues in our iPhone app."
              mobileApps={mobileApps}
            />
          ) : null}

          <p className="auth-fineprint">
            {native
              ? "New to Scrimmage? Continuing creates your account. By continuing, you agree to our "
              : "By continuing, you agree to our "}
            <LegalLink href={TERMS_URL} native={native}>
              Terms
            </LegalLink>{" "}
            and{" "}
            <LegalLink href={PRIVACY_URL} native={native}>
              Privacy Policy
            </LegalLink>
            .
          </p>
        </div>

        <footer className="auth-footer-links">
          <button type="button" className="auth-footer-link" onClick={onOpenPrivacyModal}>
            Privacy &amp; Data
          </button>
          <LegalLink href={PRIVACY_URL} native={native} className="auth-footer-link">
            Privacy Policy
          </LegalLink>
          <LegalLink href={TERMS_URL} native={native} className="auth-footer-link">
            Terms
          </LegalLink>
        </footer>
      </main>
    </div>
  );
}

const TERMS_URL = "https://playscrimmage.com/terms";
const PRIVACY_URL = "https://playscrimmage.com/privacy";

/**
 * A link to a legal page. It must be absolute: in the native app a relative href resolves inside
 * the app's own bundle and opens nothing, so there it is handed to the system browser instead.
 */
function LegalLink({
  href,
  native,
  className,
  children,
}: {
  href: string;
  native: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      className={className}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        if (!native) return;
        e.preventDefault();
        void openExternalUrl(href).catch(() => undefined);
      }}
    >
      {children}
    </a>
  );
}
