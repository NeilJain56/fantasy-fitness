import { Flag, MessageSquare, RefreshCw, Send, Trash2, VolumeX } from "lucide-react";
import { useState } from "react";
import { formatShortLocalDate } from "../lib/mvp-helpers.js";
import {
  ALLOWED_MESSAGE_REACTIONS,
  type AllowedMessageReaction,
  type LeagueMessageRecord,
} from "../lib/types.js";
import { TeamShield } from "./TeamShield.js";

interface LeagueChatCardProps {
  messages: LeagueMessageRecord[];
  selectedWeek: number;
  timeZone: string;
  currentUserId: string;
  isCommissioner: boolean;
  loading: boolean;
  busy: boolean;
  weekFilter: "week" | "all";
  onChangeWeekFilter: (mode: "week" | "all") => void;
  onRefresh: () => void;
  onPostMessage: (body: string, weekNumber?: number) => Promise<boolean>;
  onToggleReaction: (messageId: string, emoji: AllowedMessageReaction) => Promise<void>;
  onDeleteMessage: (messageId: string) => Promise<void>;
  onReportMessage?: ((messageId: string) => Promise<boolean>) | undefined;
  onMuteAuthor?: ((authorUid: string, authorName: string) => Promise<void>) | undefined;
  readOnlyViewer?: boolean | undefined;
}

const MAX_MSG_LENGTH = 280;

export function LeagueChatCard({
  messages,
  selectedWeek,
  timeZone,
  currentUserId,
  isCommissioner,
  loading,
  busy,
  weekFilter,
  onChangeWeekFilter,
  onRefresh,
  onPostMessage,
  onToggleReaction,
  onDeleteMessage,
  onReportMessage,
  onMuteAuthor,
  readOnlyViewer = false,
}: LeagueChatCardProps) {
  const [draft, setDraft] = useState<string>("");
  const [tagCurrentWeek, setTagCurrentWeek] = useState<boolean>(true);
  const [reportedIds, setReportedIds] = useState<Set<string>>(() => new Set());

  const visibleMessages = (
    weekFilter === "week" ? messages.filter((m) => m.weekNumber === selectedWeek) : messages
  ).filter((m) => !reportedIds.has(m.messageId));
  const remainingChars = MAX_MSG_LENGTH - draft.length;

  return (
    <section className="module" aria-label="League locker room chat">
      <div className="module-bar">
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <h3 className="module-bar-title">
            <MessageSquare size={16} aria-hidden="true" />
            Locker Room Chat
          </h3>
          <span className="stamp stamp-dark tabular">
            {visibleMessages.length} msg{visibleMessages.length === 1 ? "" : "s"}
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
          <div
            className="chat-filter-group"
            role="tablist"
            aria-label="Filter locker room messages"
          >
            <button
              type="button"
              role="tab"
              aria-selected={weekFilter === "week"}
              className="btn btn-dark btn-sm"
              onClick={() => onChangeWeekFilter("week")}
            >
              Week {selectedWeek}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={weekFilter === "all"}
              className="btn btn-dark btn-sm"
              onClick={() => onChangeWeekFilter("all")}
            >
              All
            </button>
          </div>
          <button
            type="button"
            className="btn btn-dark btn-sm"
            aria-label="Refresh locker room chat"
            disabled={loading || busy}
            onClick={onRefresh}
          >
            <RefreshCw size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="module-subbar">
        <span>Private league banter · Ally Flex encouragement &amp; weekly check-ins</span>
        {readOnlyViewer ? (
          <span className="stamp stamp-upcoming">READ-ONLY ON WEB</span>
        ) : (
          <span className="small tabular">{MAX_MSG_LENGTH} char limit</span>
        )}
      </div>

      {readOnlyViewer ? (
        <div className="chat-readonly-note">
          Read-only on web · Open the mobile app to post or react in Locker Room chat.
        </div>
      ) : (
        <form
          className="chat-composer"
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = draft.trim();
            if (!trimmed) return;
            void onPostMessage(trimmed, tagCurrentWeek ? selectedWeek : undefined).then((ok) => {
              if (ok) {
                setDraft("");
              }
            });
          }}
        >
          <label htmlFor="locker-room-input" className="sr-only">
            Post a message to your league locker room
          </label>
          <textarea
            id="locker-room-input"
            className="input chat-textarea"
            rows={2}
            maxLength={MAX_MSG_LENGTH}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={`Drop Week ${selectedWeek} banter, PR celebrations, or nudge your Ally Flex teammate...`}
          />
          <div className="chat-composer-footer">
            <label className="chat-week-check">
              <input
                type="checkbox"
                checked={tagCurrentWeek}
                onChange={(e) => setTagCurrentWeek(e.target.checked)}
              />
              <span>Tag Week {selectedWeek}</span>
            </label>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span
                className="small tabular"
                style={{
                  fontWeight: 700,
                  color: remainingChars <= 20 ? "var(--broadcast-red)" : "var(--ink-secondary)",
                }}
              >
                {draft.length}/{MAX_MSG_LENGTH}
              </span>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={busy || draft.trim().length === 0}
              >
                <Send size={13} aria-hidden="true" />
                Post
              </button>
            </div>
          </div>
        </form>
      )}

      {loading && visibleMessages.length === 0 ? (
        <div className="module-body">
          <p className="muted small" style={{ margin: 0 }}>
            Loading Locker Room messages...
          </p>
        </div>
      ) : visibleMessages.length === 0 ? (
        <div className="module-body">
          <p className="muted small" style={{ margin: 0 }}>
            No messages yet{weekFilter === "week" ? ` for Week ${selectedWeek}` : ""}.
            {readOnlyViewer
              ? " Post from the mobile app to start the conversation."
              : " Start the conversation above."}
          </p>
        </div>
      ) : (
        <div className="chat-feed">
          {visibleMessages.map((msg) => {
            const canDelete =
              !readOnlyViewer && (msg.authorUid === currentUserId || isCommissioner);
            return (
              <article key={msg.messageId} className="chat-msg-row">
                <div className="chat-msg-head">
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "7px",
                      minWidth: 0,
                      flexWrap: "wrap",
                    }}
                  >
                    <TeamShield userId={msg.authorUid} displayName={msg.authorName} size="xs" />
                    <strong style={{ fontSize: "0.85rem" }}>{msg.authorName}</strong>
                    {msg.weekNumber !== undefined ? (
                      <span className="stamp stamp-navy tabular">WK {msg.weekNumber}</span>
                    ) : null}
                    <span className="small muted tabular">
                      {formatShortLocalDate(msg.createdAt, timeZone)}
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                    {!readOnlyViewer && msg.authorUid !== currentUserId && onReportMessage ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        aria-label={`Report message from ${msg.authorName}`}
                        title="Report message"
                        disabled={busy}
                        onClick={() => {
                          void onReportMessage(msg.messageId).then((ok) => {
                            if (!ok) return;
                            setReportedIds((prev) => {
                              const next = new Set(prev);
                              next.add(msg.messageId);
                              return next;
                            });
                          });
                        }}
                      >
                        <Flag size={13} aria-hidden="true" />
                      </button>
                    ) : null}
                    {!readOnlyViewer && msg.authorUid !== currentUserId && onMuteAuthor ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        aria-label={`Mute ${msg.authorName}`}
                        title={`Mute ${msg.authorName}`}
                        disabled={busy}
                        onClick={() => void onMuteAuthor(msg.authorUid, msg.authorName)}
                      >
                        <VolumeX size={13} aria-hidden="true" />
                      </button>
                    ) : null}
                    {canDelete ? (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm chat-delete-btn"
                        aria-label={`Delete message from ${msg.authorName}`}
                        disabled={busy}
                        onClick={() => void onDeleteMessage(msg.messageId)}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </div>

                <p className="chat-msg-body">{msg.body}</p>

                <div className="chat-reactions">
                  {ALLOWED_MESSAGE_REACTIONS.map((emoji) => {
                    const users = msg.reactions[emoji] ?? [];
                    const iReacted = users.includes(currentUserId);
                    if (readOnlyViewer) {
                      if (users.length === 0) return null;
                      return (
                        <span key={emoji} className="reaction-pill-readonly tabular">
                          <span aria-hidden="true">{emoji}</span>
                          <span className="reaction-count">{users.length}</span>
                          <span className="sr-only">
                            {emoji} reaction{users.length === 1 ? "" : "s"}
                          </span>
                        </span>
                      );
                    }
                    return (
                      <button
                        key={emoji}
                        type="button"
                        className="reaction-btn tabular"
                        aria-pressed={iReacted}
                        aria-label={`React with ${emoji} (${users.length})`}
                        disabled={busy}
                        onClick={() => void onToggleReaction(msg.messageId, emoji)}
                      >
                        <span aria-hidden="true">{emoji}</span>
                        {users.length > 0 ? (
                          <span className="reaction-count">{users.length}</span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
