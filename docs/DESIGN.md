# Fantasy Fitness — Official Broadcast Design System (`docs/DESIGN.md`)

**Owners:** Design Team (`designer-lead`) & Read-Only Design Critic (`designer-critic` / `reviewer-design`)  
**Scope:** All frontend surfaces under `apps/web/` and `apps/marketing/` (desktop, tablet, and mobile viewports)

---

## 1. Visual Identity & Reference Standard

Fantasy Fitness draws directly from **ESPN Fantasy Football** and **NFL.com Fantasy** broadcast editorial craft: crisp tabular precision, light high-contrast stadium surfaces anchored by obsidian broadcast bars, dense box-score alignment, and zero ornamental fluff.

Every view must feel like an **official league broadcast command center**, never an AI-generated dark-slate SaaS template.

### 1.1 Modern app layer (2026-12)

The app now reads as a modern iOS/Android app while keeping the brand (shield crest, Broadcast Red accent, all three themes). The rules live in [`apps/web/src/modern.css`](../apps/web/src/modern.css), loaded after `styles.css`, and apply to the native app, the staging preview, and the web viewer alike (never forked per mode). Where §4–§5 below describe obsidian bars, uppercase condensed headers, flat underlined tabs, or "no pills", the modern layer wins:

- **Top bar:** compact and translucent (blurred `--bg-canvas`), shield crest + one large sentence-case page title (`h1.page-title`: Leagues, Settings, or the league name with a back chevron). No red stripe, no stacked brand subtitle. Small chips (`.header-chip`) mark "Preview" (staging) and "Web viewer".
- **Cards:** `max(var(--radius-md), 14px)` radius, soft `--shadow-card`, sentence-case `--font-sans` headings (`.module-bar` is light; chrome tokens are re-pointed inside it so `btn-dark`, stamps and focus rings stay legible).
- **Segmented controls:** league sub-tabs and the desktop primary nav use a `--segment-track` / `--segment-thumb` segmented control (≥ 44px). This replaces the "no pill tabs" rule for these two controls.
- **Settings:** collapsible sections render as grouped rows: icon tile + label + chevron (right when closed, down when open).
- **Bottom tab bar:** blurred `--bg-surface`, 22px icons with small labels, Broadcast Red active state, safe-area bottom padding.
- **Copy:** one short line at most per explanation; success messages are self-dismissing `.toast`s; errors stay as banners.
- **Edge to edge:** `html`/`body`/`#root` fill `100dvh` with `--bg-canvas` and `overscroll-behavior: none`; safe areas are padded with `env(safe-area-inset-*)`; Capacitor uses `ios.contentInset: "never"` and a canvas `backgroundColor`. `theme-color` is each theme's canvas.
- **Width:** the top bar and content are capped at `960px` and centered on wide screens.
- **Setup walkthrough** (`SetupWalkthrough`): full-screen, one idea per screen (Welcome → Which watch → Connect → Done), big tiles, Skip top right on every screen, step dots + one primary button at the bottom. Shown once per user in the app only; Settings → Watch and data has the same connect flow. See [`specs/mobile-walkthrough-and-modern-ui.md`](./specs/mobile-walkthrough-and-modern-ui.md).

---

## 2. Color System (Broadcast Light Canvas + Obsidian Chrome)

All colors below are canonical tokens implemented and maintained in [`apps/web/src/styles.css`](../apps/web/src/styles.css).

### Topbar & Broadcast Module Chrome (Dark Anchors)
| Token | Hex | Role |
| :--- | :--- | :--- |
| `--bg-obsidian` | `#121316` | Global top broadcast bar background, primary wordmark frame |
| `--bg-charcoal` | `#1D2025` | Secondary sub-headers, table toolbar headers |
| `--bg-module-bar` | `#181A1F` | Matchup Center & card section dark header strips |
| `--broadcast-red` | `#CC0000` | 3px top broadcast stripe, active tab underline, live/matchup emphasis |
| `--broadcast-red-hover` | `#A30000` | Red button hover state |
| `--broadcast-red-tint` | `#FDF2F2` | Subtle error banner & opponent trailing accents |

### Stadium Canvas & Surfaces (Light Content Surfaces)
| Token | Hex | Role |
| :--- | :--- | :--- |
| `--bg-canvas` | `#EDEFF2` | Stadium Light Gray page backdrop |
| `--bg-surface` | `#FFFFFF` | Pure White primary modules, scoreboard cards, and data tables |
| `--bg-zebra` | `#F7F8FA` | Subtle alternating table rows & secondary inset containers |
| `--bg-col-header` | `#F1F3F6` | Dense uppercase table column header bar & totals footer |
| `--border-subtle` | `#D5D9E0` | Primary crisp `1px solid` module and row hairlines |
| `--border-strong` | `#C5CBD6` | Inputs, control outlines, and structural dividers |

### Semantic Sports Accents
| Token | Hex | Soft Tint | Role |
| :--- | :--- | :--- | :--- |
| `--navy` | `#0052A5` | `#EEF4FB` | Primary user CTA, active links, home team probability bar, focus outlines |
| `--turf-green` | `#157347` | `#ECFDF3` | Playoff-seed left stripe, verified watch sync stamps, positive point diff |
| `--flag-gold` | `#B45309` | `#FEF9EC` | Highlighted Ally `FLEX` slot, `MANUAL` provenance badge, stat corrections *(WCAG AA >= 4.5:1 on white/tint)* |
| `--flag-amber` | `#D97706` | — | Warning/IR indicator strokes or `#121417` dark-ink badges only *(never light text or small text directly on white)* |

### Ink Hierarchy
| Token | Hex | Role |
| :--- | :--- | :--- |
| `--ink-primary` | `#121417` | Headlines, team names, scoreboard totals, primary table cells |
| `--ink-secondary` | `#4B5563` | Subtitles, secondary stats, column descriptions |
| `--ink-muted` | `#6B7280` | Schedule metadata, footer notes, locked state hints *(WCAG AA compliant on `#FFFFFF` / `#F7F8FA`)* |
| `--ink-on-dark` | `#F9FAFB` | White text on `#121316` / `#181A1F` / `#CC0000` / `#0052A5` |

---

## 3. Typography & Numeric Precision

- **Display / Broadcast Numerals & Headers (`--font-display`):** **Barlow Condensed** (`600, 700, 800`) — used strictly for scoreboard point totals, team names, dark section header bars, and fixed-width position slot tags. *(When bundled font files or CSP rules allow, prefer self-hosted webfont files over third-party CDNs.)*
- **UI Body & Dense Tables (`--font-sans`):** **Inter** (`400, 600, 700`) — used for box-score cells, standings tables, Ally Flex controls, forms, and league rules.
- **Tabular Figures Rule:** **Every** number, score, date, W-L-T record, seed, percentage, step count, and timer MUST carry `font-variant-numeric: tabular-nums` so numbers align vertically down every column.
- **Heading Discipline:** Exactly **one `<h1>`** per page (the page title in the `apps/web/` top bar, prefixed with a visually hidden "Fantasy Fitness ·"; on `apps/marketing/`, the topbar wordmark uses `<a>`/`<span>` and the sole `<h1>` sits on the hero editorial headline for hierarchy and SEO). Card titles use semantic `<h2>` and `<h3>`.

---

## 4. Geometry & Elevation

- **Tight Broadcast Radii:**
  - `6px` (`--radius-md`): Main white broadcast modules and scoreboard panels.
  - `4px` (`--radius-sm`): Action buttons, form inputs, `<select>`, week selector tiles, and code blocks.
  - `3px` (`--radius-xs`): Crisp athletic stamps (`LIVE`, `FINAL`, `WATCH`, `MANUAL`, `FLEX`, position slot tags).
- **Elevation:** Crisp `1px solid var(--border-subtle)` edges backed by ultra-subtle grounded shadow (`0 1px 2px rgba(16, 24, 40, 0.05)`). Never rely on drop-shadow blurs or glowing borders for hierarchy.

---

## 5. Mandatory Fantasy Football Broadcast Patterns

All views in Fantasy Fitness MUST enforce these architectural UI patterns:

1. **Obsidian Top Broadcast Bar & Flat Tabs:**
   - Top `#121316` header topped with a continuous `3px` Broadcast Red `#CC0000` stripe.
   - Left athletic league shield + Barlow Condensed `FANTASY FITNESS` title + league subtitle.
   - Center navigation uses flat bottom-underlined tabs (`3px solid #CC0000` active indicator) — **never pill buttons**.
2. **League Page Header + Sub-Tabs (`LeagueDetailView`)** *(replaces the old scoreboard ticker strip and season schedule strip)*:
   - Opening a league from the Leagues list puts the league name in the top bar title with a back chevron (the Leagues tab or a left-edge right swipe also returns). The role is announced in a visually hidden `<h2>`.
   - Directly under it, a segmented `role="tablist"` of sub-tabs: **Matchup · Standings · Ally**, plus **Manage** for the commissioner only, with `>= 44px` targets. Arrow, Home, and End keys move between them. While the user's sync is unverified, Matchup shows one `.sync-nudge` line, "Connect your watch to start scoring", linking to Settings → Watch and data.
   - The week is changed only by the compact `‹ This week (Wk N) ›` stepper on the matchup card (`>= 44px` arrow buttons; it steps back through past weeks, up to this week). Never show `Week X / N` or `Rules vN` labels in page chrome.
3. **Deterministic SVG Team Shields / Monogram Crests (`TeamShield`):**
   - Each manager receives a consistent, deterministic SVG athletic shield crest derived from `userId` + `displayName` initials across Leagues, Matchup, Standings, Ally Flex, and Playoff Bracket views, using curated athletic colors (Royal Navy, Cardinal, Turf, Burnt Orange, Steel, Maroon; Charcoal `#374151` + `LM` for `LEAGUE_MEDIAN_OPPONENT_ID`).
4. **ESPN-Style Matchup Center (`MatchupView`):**
   - Dark `#181A1F` header strip showing the week's `DATE RANGE`, a crisp solid status stamp (`LIVE`, `FINAL`, `UPCOMING`, `CORRECTING`), and a compact `Scoring Rules` button, followed by the `‹ This week (Wk N) ›` week stepper row. Action buttons (`Set Ally Flex`, `Apply IR Pass`) sit in the strip under the banner. There is no league chat.
   - Crisp white head-to-head banner featuring large shields (`TeamShield size="lg"`), Manager/Team Name, `#Seed · W-L` record (or `W-L-T` when ties exist; omit seed or show unseeded status during `schedulePending`/pre-Week-1), giant Barlow Condensed tabular scores, `IR FLOOR` stamp if active, and center Win Probability split bar (League Navy vs Broadcast Red + point differential).
5. **Symmetrical Lineup Box Score (`YOUR TEAM | PTS | SLOT | PTS | OPPONENT`):**
   - Seven structured scoring rows anchored by a fixed-width center `SLOT` column:
     - `STEP` (Daily Steps), `SLP` (Sleep Recovery), `Z2` (Zone 2 Aerobic), `ACT` (Active + Workouts), `STRK` (Consistency Streak), `CRDO` (Cardio Trend), and Flag Gold highlighted `FLEX` (Weekly Ally Flex teammate pick + drafted category).
   - Bold numeric emphasis on whichever team won that slot; summary sublabels underneath your team computed strictly from `mySide.ownBreakdown.dailyBreakdowns` (steps total, `Xh Ym` average sleep, Zone 2 mins, active mins + qualifying workouts).
   - **Privacy Invariant:** Teammate/opponent raw OR aggregated biometrics (`steps`, `sleepMinutes`, `zone2Minutes`, `activeMinutes`, or `dailyBreakdowns`) must NEVER be computed or rendered for opponents — display **only** category points, Ally Flex pick label/points, and non-biometric counts/stamps (`consistencyStreakDays`, resolved day counts, `IR FLOOR`).
   - Concludes with a shaded `TOTAL` comparison footer row.
6. **Dense Editorial Tables & Playoff Bracket Tree:**
   - Uppercase `11px` letter-spaced column headers (`#F1F3F6` fill), right-aligned tabular numeric columns, `3px` Turf Green `#157347` left border stripe on playoff-qualifying rows, explicit `PLAYOFF CUTOFF` horizontal divider row, and side-by-side **Championship Bracket** + **Redemption Cup (Consolation Bracket)** tournament tree cards with seed tags and `FIRST-ROUND BYE` stamps.
7. **Sample-Data Marker (staging only):**
   - The public demo sandbox and its DEMO strip were removed in favor of staging ([`specs/remove-demo.md`](./specs/remove-demo.md)). Staging's browser preview marks sample data with a single compact `APP PREVIEW · SAMPLE DATA` header stamp — never a loud gradient banner.
8. **Two Tabs: Leagues · Settings (`LeaguesView` + league page):**
   - The bottom bar and desktop nav show exactly two tabs in every mode. App open always lands on the Leagues list. There is no app footer on any page.
   - The Leagues list holds exactly three things: **Your Leagues**, **Join a League**, and **Create a League**. It has no league tools, no `ACTIVE` marker, and no sync status (that lives in Settings → Watch and data). Join and Create are never gated on a verified sync.
   - **League stat card** (`.league-card`, one per league on a `--bg-zebra` module body): a single `>= 44px` button whose accessible name starts with `Open <league name>`. A `5px` left accent bar (`--league-accent-commissioner`, Broadcast Red, for leagues you run; `--league-accent-member`, Navy, otherwise), `TeamShield`, the league name in the display font, a `COMMISSIONER`/`MANAGER`/`DEMO` stamp, and a chevron. Below, three stat tiles: **Managers** (`8/12`), **Week** (`Wk 3 · of 16`; before kickoff the kickoff date over `Kickoff`; after the season `Final`), and **Your rank** (`#2`, or `—` before kickoff or when unknown). Ranks load lazily from each league's standings (signed-in, non-demo leagues, 2 at a time, cached per session).
   - League tools live in the league page: the commissioner's **Manage** sub-tab (Invites, League settings + Lock Season Schedule, Scoring rules, Roster, Delete) and, for everyone else, a collapsed **League Info** module at the bottom of Standings (roster, scoring rules, Leave League). Personal settings (team name, time zone, day reset) and your last 7 days of watch totals live in Settings, never in a league.
9. **Collapsible Sections (native `<details>/<summary>`):**
   - `details.module.module-disclosure > summary.module-bar`: a whole module that collapses; dark bar summary with a CSS chevron (rotates when open), `>= 44px` tall, white `:focus-visible` outline.
   - `details.disclosure-group > summary.disclosure-summary` (+ `.disclosure-title`, `.disclosure-meta`, `.disclosure-body`): flat, full-bleed row groups stacked inside a module with `1px` hairlines (never card-in-card). `>= 48px` summary rows, uppercase `0.8rem` labels, `--bg-col-header` fill when open. `.is-danger` turns the label Broadcast Red; `.is-inset` is the single bordered variant used inside a padded module body (e.g. Create → Advanced options).
   - Sections are collapsed by default unless the section is the obvious next step (e.g. Join/Create with zero leagues).
10. **Settings — six collapsible sections:**
   - Every section is a `ModuleDisclosure`; the first one shown starts open, the rest are collapsed. Order: **Profile** (team name, time zone with "Use league default", day reset hour; one Save; applies to all leagues) · **Watch and data** (watch picker + Connect button with a one-line brand tip in the app, or read-only active source in the web viewer; then, in the same card under Sync Now, the sync status, fixes for missing data, big stat tiles for the latest day, a small card per earlier day and a collapsed "What your watch sent"; opens on arrival from the Matchup nudge) · **Notifications** · **Appearance** · **Help and support** · **Account**.
   - **Notifications:** three `role="switch"` toggles (Ally pick reminder, Weekly result, Sync problem) saved immediately to the account profile (optimistic; reverts with an error banner on failure), plus "Notifications are delivered to the Fantasy Fitness phone app." The web viewer shows "Manage notifications in the Fantasy Fitness phone app." with the mobile-app callout instead; the demo host hides the section.
   - **Appearance:** a radio group of Automatic · Classic · Dark · Cute with fixed-color swatches (see §8).
   - **Help and support:** `.settings-row` rows (`>= 48px`): How scoring works and Help center (support site, system browser in the native app), Contact support and Report a problem (`mailto:`; the report carries only app version and platform), and App version.
   - **Account:** name, Sign Out (the only one in the signed-in app; pre-app screens keep their own), Muted managers (only when non-empty), then `.settings-legal` (Privacy & Data Control, Privacy Policy, Terms of Service, Support) directly above Delete Account.

---

## 6. Anti-AI-Slop Rules (Hard `REQUEST_CHANGES` Violations)

The Design Critic (`designer-critic` / `reviewer-design`) MUST reject (`REQUEST_CHANGES`) any PR touching `apps/web/` or `apps/marketing/` that violates ANY rule below:

1. **No Dark-Slate + Neon SaaS Theme:** Zero `#090d16` / `#111827` dark card stacks paired with `#e11d48` neon rose or `#10b981` neon emerald glows.
2. **No Purple/Violet Accents on Dark Themes:** Purple/indigo/violet gradients or borders are strictly forbidden.
3. **No Pill-Shaped Tab Navigation:** Top nav tabs and filter controls must not use `border-radius: 9999px` pill shells (`nav-pill`).
4. **No Glowing Outlines or Neon Borders:** No colored neon box-shadows around cards or buttons.
5. **No Headline Biscuit Pills or Gradient Keywords:** Never place pulsing pill badges above headlines or apply CSS `background-clip: text` gradients to text.
6. **No Grid/Mesh Wallpaper Backgrounds:** No decorative SVG/CSS coordinate grids or particle overlays behind content.
7. **No 3+ Level Nested Rounded Cards:** Flatten hierarchies into crisp headered modules + horizontal rows/tables.
8. **No Raw Data Provenance Leaks or Tech-Stack Copy:** Visible UI text must never name internal cloud vendors, databases, frameworks, or SDKs.
9. **No Missing Visual Proof:** UI changes cannot be approved from JSX alone — real `browser` screenshots on desktop (`1280x800`) and mobile (`390x844`) must be inspected.

---

## 7. Accessibility & Responsive Standards

- **Contrast:** Maintain `>= 4.5:1` contrast (WCAG AA) for all body text, secondary labels, timestamps, and badge text.
- **Mobile (`390x844`) Touch & Overflow:** Zero horizontal page overflow (`document.documentElement.scrollWidth <= window.innerWidth`); all primary tabs, week buttons, form fields, and action buttons keep `>= 44px` interactive height; the fixed, blurred bottom tab bar (always exactly `leagues`, `settings`) stays above iOS safe-area insets; no blank areas show when overscrolling at the top or bottom.
- **Keyboard Focus:** Clear `2px solid var(--navy)` (`:focus-visible`) outline on interactive controls, including the top bar, segmented controls, and bottom tab bar.

---

## 8. Themes (Settings → Appearance)

Three themes share one set of CSS custom properties. Classic is `:root`; Dark and Cute are `[data-theme="dark"]` / `[data-theme="cute"]` blocks in `styles.css` that only override tokens, plus a few Cute shape rules at the end of the file. `index.html` sets `data-theme` on `<html>` before first paint from `localStorage.ff_theme` (`auto` follows `prefers-color-scheme`); `lib/theme.ts` keeps it in sync and updates `<meta name="theme-color">` to the theme canvas (`#EDEFF2` / `#0F1115` / `#F4FBF8`). The choice is per device. The default is Classic.

**Rule:** components never hardcode colors. Use the tokens: surfaces (`--bg-*`), ink (`--ink-*`), chrome text (`--ink-on-chrome`, `--ink-on-chrome-soft`, `--chrome-hover`, `--focus-on-chrome`), solid accent fills and the text on them (`--fill-navy|red|turf|gold`, `--ink-on-fill`), accent hairlines (`--navy-border`, `--red-border`, `--turf-border`, `--gold-border`), status ink (`--alert-error-ink`, `--alert-success-ink`), shape (`--radius-*`, `--radius-btn`), and lettering (`--caps`, `--tracking`: write `text-transform: var(--caps)` and `letter-spacing: calc(0.05em * var(--tracking))`). Exceptions: the brand crest SVG, `TeamShield` crests, theme swatches, and the Apple/Google sign-in buttons keep their brand colors.

| Token | Classic | Dark | Cute |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#EDEFF2` | `#0F1115` | `#F4FBF8` |
| `--bg-surface` (cards) | `#FFFFFF` | `#191C22` | `#FFFFFF` |
| `--bg-obsidian` (legacy chrome; the modern top bar and tab bar use the canvas/surface) | `#121316` | `#16191F` | `#D9D2F7` |
| `--bg-module-bar` | `#181A1F` | `#20242C` | `#D9D2F7` |
| `--ink-on-chrome` | `#FFFFFF` | `#E6E8EC` | `#3F3486` |
| `--ink-primary` / `--ink-muted` | `#121417` / `#6B7280` | `#E6E8EC` / `#9AA1AD` | `#2F4A40` / `#5A776C` |
| `--border-subtle` | `#D5D9E0` | `#2C313A` | `#C6EAD9` |
| `--broadcast-red` | `#CC0000` | `#FF3B3B` | `#C43D5E` |
| `--navy` (links, focus) | `#0052A5` | `#6EA8FF` | `#5848C2` |
| `--fill-navy` / `--ink-on-fill` (primary button) | `#0052A5` / `#FFFFFF` | `#2563C9` / `#FFFFFF` | `#7FD3B0` / `#1F4D3D` |
| `--radius-md` / `--radius-sm` / `--radius-btn` | `6px` / `4px` / `4px` | same as Classic | `20px` / `14px` / `999px` |

- **Dark:** near-black surfaces, light text, brighter red accent. Accent tokens used as text are lightened for contrast; solid fills (`--fill-*`) stay dark enough for white text (WCAG AA).
- **Cute (mint and lavender):** lavender header, module bars, and sub-tabs with deep-violet ink; mint canvas, white cards with `1.5px` mint borders; mint primary buttons with dark-green text; pill buttons and stamps (soft pastel pills); rounder cards and inputs; **Nunito** for body and headings (`@fontsource/nunito`, only downloaded when Cute is on); no uppercase or tracked broadcast lettering (`--caps: none`, `--tracking: 0`); a mint stripe replaces the red header stripe. `--ink-muted` is `#5A776C` (darker than the `#6F8D82` mockup) to keep 4.5:1 on white. Cute is an approved exception to the purple and pill rules in §6.
