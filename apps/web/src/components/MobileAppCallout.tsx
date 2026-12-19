import { Check, Copy, ExternalLink, Smartphone } from "lucide-react";
import { useState } from "react";
import { resolveSafeExternalUrl } from "../lib/native-platform.js";

export interface MobileAppCalloutProps {
  heading: string;
  body: string;
  mobileApps?:
    | {
        iosAppUrl: string | null;
        androidAppUrl: string | null;
      }
    | undefined;
  pendingJoinCode?: string | null | undefined;
  compact?: boolean | undefined;
}

export function MobileAppCallout({
  heading,
  body,
  mobileApps,
  pendingJoinCode = null,
  compact = false,
}: MobileAppCalloutProps) {
  const [inviteCopied, setInviteCopied] = useState(false);
  const iosAppUrl = mobileApps?.iosAppUrl ? resolveSafeExternalUrl(mobileApps.iosAppUrl) : null;
  const androidAppUrl = mobileApps?.androidAppUrl
    ? resolveSafeExternalUrl(mobileApps.androidAppUrl)
    : null;
  const hasStoreUrls = Boolean(iosAppUrl || androidAppUrl);

  function handleCopyInviteCode() {
    if (!pendingJoinCode) return;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(pendingJoinCode).catch(() => undefined);
    }
    setInviteCopied(true);
    setTimeout(() => setInviteCopied(false), 2000);
  }

  return (
    <div className={`mobile-app-callout${compact ? " is-compact" : ""}`}>
      <div className="mobile-app-callout-head">
        <Smartphone size={compact ? 14 : 16} color="var(--navy)" aria-hidden="true" />
        <strong className="mobile-app-callout-title">{heading}</strong>
      </div>
      <p className="small mobile-app-callout-body">{body}</p>

      {pendingJoinCode ? (
        <div className="mobile-app-invite-row" role="status">
          <span className="small">
            Invite code: <code className="tabular">{pendingJoinCode}</code>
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
      ) : null}

      {hasStoreUrls ? (
        <div className="mobile-app-store-actions">
          {iosAppUrl ? (
            <a
              href={iosAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-primary btn-sm mobile-app-callout-btn"
            >
              Download on the App Store
              <ExternalLink size={13} aria-hidden="true" />
            </a>
          ) : null}
          {androidAppUrl ? (
            <a
              href={androidAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary btn-sm mobile-app-callout-btn"
            >
              Get it on Google Play
              <ExternalLink size={13} aria-hidden="true" />
            </a>
          ) : null}
        </div>
      ) : (
        <div className="mobile-app-beta-row">
          <div className="mobile-app-beta-badges">
            <span className="stamp stamp-dark">iOS App · Apple Health</span>
            <span className="stamp stamp-dark">Android App · Health Connect</span>
          </div>
          <p className="small muted mobile-app-beta-note">
            Mobile beta links are shared with your league invite.
          </p>
        </div>
      )}
    </div>
  );
}
