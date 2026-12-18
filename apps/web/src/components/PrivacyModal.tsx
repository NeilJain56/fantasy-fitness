import { Lock, Shield, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import { useAccessibleModal } from "../lib/useAccessibleModal.js";

interface PrivacyModalProps {
  isOpen: boolean;
  onClose: () => void;
  isSignedIn: boolean;
  onPurgeAllData: () => Promise<boolean>;
  onResetDemo: () => void;
  onRequireSignIn: () => void;
  busy: boolean;
}

export function PrivacyModal({
  isOpen,
  onClose,
  isSignedIn,
  onPurgeAllData,
  onResetDemo,
  onRequireSignIn,
  busy,
}: PrivacyModalProps) {
  const modalRef = useRef<HTMLElement>(null);
  const [confirmStep, setConfirmStep] = useState<boolean>(false);
  const [confirmPhrase, setConfirmPhrase] = useState<string>("");

  const handleClose = () => {
    setConfirmStep(false);
    setConfirmPhrase("");
    onClose();
  };

  useAccessibleModal(isOpen, modalRef, handleClose);

  if (!isOpen) {
    return null;
  }

  const canExecutePurge = confirmPhrase.trim().toUpperCase() === "DELETE";

  return (
    <div className="modal-backdrop">
      <button
        type="button"
        className="modal-scrim-close"
        aria-label="Close privacy & data modal"
        onClick={handleClose}
      />
      <section
        ref={modalRef}
        tabIndex={-1}
        className="modal-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="privacy-modal-title"
      >
        <div className="module-bar">
          <h2 id="privacy-modal-title" className="module-bar-title">
            <Shield size={16} aria-hidden="true" />
            Privacy, Sync Trust &amp; Data Control
          </h2>
          <button
            type="button"
            className="btn btn-dark btn-sm"
            aria-label="Close privacy dialog"
            onClick={handleClose}
          >
            <X size={14} aria-hidden="true" />
            Close
          </button>
        </div>

        <div
          className="modal-body"
          style={{ display: "flex", flexDirection: "column", gap: "14px" }}
        >
          <div className="privacy-callout">
            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
              <Lock size={15} color="#0052A5" aria-hidden="true" />
              <strong>What League Teammates Can &amp; Cannot See</strong>
            </div>
            <p className="small" style={{ margin: "0 0 6px" }}>
              Teammates and weekly opponents <strong>never</strong> see your daily step counts,
              sleep hours, resting heart rate, workouts, or workout timestamps. Only your weekly
              category point totals, your Ally Flex picks, and your non-biometric Sync Trust tier
              are shared on league scoreboards.
            </p>
            <p className="small muted" style={{ margin: 0 }}>
              Every watch link grants read-only activity access and can be disconnected at any time.
            </p>
          </div>

          <div>
            <h3 className="privacy-section-title">Sync Trust Tiers</h3>
            <div className="trust-legend-grid">
              <div className="trust-legend-row">
                <span className="stamp stamp-turf">VERIFIED WATCH</span>
                <span className="small">
                  Every scored day came automatically from your wearable app or watch connection.
                </span>
              </div>
              <div className="trust-legend-row">
                <span className="stamp stamp-navy">HYBRID</span>
                <span className="small">
                  Watch auto-sync paired with manual fills on empty fields — verified watch values
                  can never be overwritten manually.
                </span>
              </div>
              <div className="trust-legend-row">
                <span className="stamp stamp-correcting">MANUAL</span>
                <span className="small">
                  Logged with Studio Check-In tiles or manual day entry before Sunday night lock.
                </span>
              </div>
              <div className="trust-legend-row">
                <span className="stamp stamp-upcoming">NO DATA</span>
                <span className="small">
                  No daily activity logged for the selected matchup week yet.
                </span>
              </div>
            </div>
          </div>

          <div className="danger-zone" style={{ marginTop: 0 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "10px",
                flexWrap: "wrap",
              }}
            >
              <div>
                <strong style={{ fontSize: "0.88rem", color: "var(--broadcast-red)" }}>
                  {isSignedIn ? "Erase All Personal Health Data" : "Demo Sandbox Storage"}
                </strong>
                <div className="small muted">
                  {isSignedIn
                    ? "Permanently deletes all your synced snapshots, workouts, connected gear links, and sync tokens."
                    : "In Interactive Demo Mode, all stats live locally in your browser session and reset anytime."}
                </div>
              </div>
              {isSignedIn ? (
                !confirmStep ? (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={busy}
                    onClick={() => setConfirmStep(true)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    Delete All My Health Data
                  </button>
                ) : null
              ) : (
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      onResetDemo();
                      handleClose();
                    }}
                  >
                    Reset Demo Data
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      handleClose();
                      onRequireSignIn();
                    }}
                  >
                    Sign In with Google
                  </button>
                </div>
              )}
            </div>

            {isSignedIn && confirmStep ? (
              <div
                style={{
                  marginTop: "10px",
                  paddingTop: "10px",
                  borderTop: "1px solid rgba(204, 0, 0, 0.25)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "8px",
                }}
              >
                <label htmlFor="confirm-purge-input" className="field-label">
                  Type DELETE to confirm permanent erasure
                </label>
                <div
                  style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}
                >
                  <input
                    id="confirm-purge-input"
                    type="text"
                    className="input"
                    style={{ flex: "1 1 180px" }}
                    value={confirmPhrase}
                    onChange={(e) => setConfirmPhrase(e.target.value)}
                    placeholder="DELETE"
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="btn btn-red btn-sm"
                    disabled={busy || !canExecutePurge}
                    onClick={() => {
                      void onPurgeAllData().then((ok) => {
                        if (ok) {
                          handleClose();
                        }
                      });
                    }}
                  >
                    Confirm Permanent Deletion
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setConfirmStep(false);
                      setConfirmPhrase("");
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}
