import { ArrowRight, Check, Copy, LogIn, ShieldCheck, Ticket, Trophy, Watch } from "lucide-react";
import { useState } from "react";
import { formatCalendarDate, isInAppWebView } from "../lib/mvp-helpers.js";
import { getNativePlatform, isNativeApp } from "../lib/native-platform.js";
import type { InvitePreviewResponse } from "../lib/types.js";

export interface LoginViewProps {
  demoUrl: string;
  authEnabled: boolean;
  busy: boolean;
  bannerError: string | null;
  authFallbackUrl: string | null;
  bannerSuccess: string | null;
  pendingJoinCode: string | null;
  invitePreview: InvitePreviewResponse | null;
  invitePreviewLoading: boolean;
  onDismissPendingInvite: () => void;
  onSignInGoogle: () => void;
  onSignInApple: () => void;
  onOpenPrivacyModal: () => void;
}

export function LoginView({
  demoUrl,
  authEnabled,
  busy,
  bannerError,
  authFallbackUrl,
  bannerSuccess,
  pendingJoinCode,
  invitePreview,
  invitePreviewLoading,
  onDismissPendingInvite,
  onSignInGoogle,
  onSignInApple,
  onOpenPrivacyModal,
}: LoginViewProps) {
  const [webViewCopied, setWebViewCopied] = useState(false);
  const showIosApple = isNativeApp() && getNativePlatform() === "ios";
  const showWebViewHint =
    typeof navigator !== "undefined" && isInAppWebView(navigator.userAgent, isNativeApp());

  return (
    <div className="auth-gate-shell">
      <div className="auth-gate-card">
        <div className="auth-gate-header">
          <div className="brand-crest">
            <svg width="36" height="36" viewBox="0 0 64 64" fill="none" aria-hidden="true">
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
          <div>
            <p className="auth-kicker">OFFICIAL LEAGUE ENTRY</p>
            <h1 className="auth-title">Sign in to Fantasy Fitness</h1>
          </div>
        </div>

        <p className="auth-lead">
          Manage all your private friend leagues, verify your wearable sync, and track weekly
          head-to-head matchups from one account.
        </p>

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

        {showWebViewHint ? (
          <div className="webview-banner" role="note">
            <span className="small">
              Opening from an in-app browser? Google Sign-In works best in Safari or Chrome. Copy
              this link to open outside this app.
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
          <section className="auth-invite-box" aria-label="League invite ticket">
            <div className="auth-invite-bar">
              <span className="auth-invite-label">
                <Ticket size={14} aria-hidden="true" />
                Private League Invite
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
                  Verifying invite ticket...
                </p>
              ) : invitePreview?.valid ? (
                <>
                  <div className="auth-invite-top">
                    <div>
                      <h2 className="auth-invite-name">
                        {invitePreview.leagueName ?? "Private Fantasy Fitness League"}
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
                    <span>
                      {invitePreview.totalWeeks ?? 16} wks ({invitePreview.regularSeasonWeeks ?? 13}{" "}
                      reg)
                    </span>
                    <span>
                      Kickoff{" "}
                      {invitePreview.seasonStartDate
                        ? formatCalendarDate(invitePreview.seasonStartDate)
                        : "Upcoming Monday"}
                    </span>
                  </div>
                </>
              ) : (
                <p className="muted small" style={{ margin: 0 }}>
                  {invitePreview?.message ??
                    "This invite code is invalid, revoked, maxed out, or expired."}
                </p>
              )}
            </div>
          </section>
        ) : null}

        <div className="auth-cta-stack">
          {showIosApple ? (
            <button
              type="button"
              className="btn btn-apple auth-btn-lg"
              disabled={busy}
              onClick={onSignInApple}
            >
              <LogIn size={16} aria-hidden="true" />
              Sign in with Apple
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-red auth-btn-lg"
            disabled={busy}
            onClick={onSignInGoogle}
          >
            <LogIn size={16} aria-hidden="true" />
            {pendingJoinCode ? "Sign In with Google to Join" : "Sign In with Google"}
          </button>
          {!authEnabled ? (
            <p className="small muted" style={{ margin: 0, textAlign: "center" }}>
              Sign-in requires live Firebase environment configuration. Try the interactive demo
              below to explore right now.
            </p>
          ) : null}
        </div>

        <ol className="auth-steps" aria-label="How getting started works">
          <li className="auth-step-item">
            <span className="auth-step-num">1</span>
            <div>
              <strong>Sign in</strong>
              <span className="small muted">One account holds all your leagues.</span>
            </div>
          </li>
          <li className="auth-step-item">
            <span className="auth-step-num">2</span>
            <div>
              <strong>
                <Watch size={13} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> Verify data
                sync
              </strong>
              <span className="small muted">
                Connect a watch, import a file, or verify a token.
              </span>
            </div>
          </li>
          <li className="auth-step-item">
            <span className="auth-step-num">3</span>
            <div>
              <strong>
                <Trophy size={13} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> Join or
                create leagues
              </strong>
              <span className="small muted">Play in multiple private friend leagues.</span>
            </div>
          </li>
        </ol>

        <div className="auth-footer-links">
          <a href={demoUrl} className="auth-demo-link">
            Want to explore first? Try the Interactive Demo
            <ArrowRight size={14} aria-hidden="true" />
          </a>
          <button type="button" className="link-inline" onClick={onOpenPrivacyModal}>
            <ShieldCheck size={14} aria-hidden="true" />
            Privacy &amp; Data Control
          </button>
        </div>
      </div>
    </div>
  );
}
