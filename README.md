# beRuang

**Catch the thought before it disappears. Bring it back later. Connect it with other ideas.**

beRuang is a warm, zero-cost, multi-user personal thinking & creative studio built for Android phone capture, iPad browsing, and desktop connecting — hosted on **Cloudflare Pages** + **Convex** (`beruang-d4h.pages.dev`).

---

## Why beRuang Exists

You see a reel, post, or moment in daily life, and a good thought clicks in your head. You hit Save — and a week later the reel survives, while your thought is gone.

beRuang solves that in three calm loops:
1. **Catch** the thought in under 10 seconds (via Android Share menu, `+` Quick Capture, `Ctrl+K`, screenshot paste `Ctrl+V`, or built-in voice-to-text).
2. **Bring it back** on **Home**, where the bear mascot gently resurfaces one old thought each day so you can add a dated follow-up line or connect it to another idea.
3. **Connect** ideas spatially on an endless **Canvas** (with an embedded **Map** view) and organize visual references on your **Board** design library.

---

## Key Features

### Home & The Bear Mascot
- **Daily resurfacing (zero AI):** Picks one older, unconnected thought from across your spaces and keeps it steady for the day unless you tap **Another one**.
- **Optional Bear AI (Gemini, OFF by default):** Includes **Weekly AI Recap** on Home, **Ask Bear AI** inside **Find or Add (`Ctrl+K`)**, and an **Ask the Bear** thinking chatbot. Each feature has its own global Admin ON/OFF switch (plus a Master kill-switch), whole-app & per-person token usage tracking in **Admin Console → AI**, strict anti-coding/anti-abuse guardrails (`convex/aiGuard.ts`), hard monthly caps, and private-only filtering (never sends shared spaces, photos, or emails).
- **Add a line & Connect:** Append dated reflections without overwriting the original thought, or link two thoughts directly from Home.
- **Today’s tasks & Latest 3 thoughts:** Calm, one-screen layout — never a noisy wall of saved reels.
- **Dress up the bear:** 6 fur colors and 6 accessories (beret, glasses, scarf, sprout, headphones) reflected everywhere the bear appears.

### Thoughts (Unified Notes + Quotes)
- One place for a 4-word spark or a full checklist page.
- Separate **My thought** (primary) and **Quoted passage** (visually distinct), plus optional **Source** (who said it, where it's from, URL), **Images**, **Later lines**, **Checklists**, **`#tags`**, and **`[[` wiki-links** with bidirectional **Backlinks**.
- **Screenshot paste (`Ctrl+V` / `Cmd+V`):** Paste into an active thought, onto the Canvas, onto the Board, or anywhere else to open a new thought with the bear asking *"Ooh, what'd you think?"*.
- **Backward compatible:** Legacy Notes & Quotes migrate idempotently into `thoughts` without deleting old tables; old JSON backups still restore cleanly.

### Share From Phone (PWA Web Share Target) & Voice
- Installable PWA (`public/manifest.webmanifest` + network-first `public/sw.js`) so beRuang appears in Android’s Share menu from Instagram, X, YouTube, TikTok, and Chrome.
- Classifies source links purely from the URL (never blocked by Instagram) and safely fetches regular webpage titles server-side with SSRF protection.
- Handles **duplicate links** (offers to add a line to your existing thought), **signed-out shares**, and **airplane mode** (offline queue auto-syncs when reconnected).
- **Voice-to-text (Talk instead of type):** Uses the browser’s native Speech Recognition API (Indonesian & English, hold-to-talk or tap-to-toggle, zero AI cost, never keeps recordings).

### Canvas + Embedded Map
- Infinite dotted canvas with pan/zoom, freehand **Pen / Marker / Eraser**, draggable & resizable cards (**Sticky**, **Photo**, **Colors**, **Live Thought**, **Tasks**, **Link**), and connecting wires.
- **Free | Map** switcher right inside Canvas — toggle to the automatic connection graph without ever moving your cards, with one color for each kind of thing.
- **Sticky → Thought** in one tap, plus phone-friendly card linking with canvas panning and a searchable card picker.

### Board (Design Library)
- Organize references by **Collections** (e.g., `Portfolio`, `BOJAWI`) and `#tags`.
- **Automatic 5-color palette extraction** on-device for uploaded photos (no AI) with 1-tap hex copy and **Save as palette**.
- Extensible library card types: **Photos**, **Color palettes**, **Font pairs**, **UI snippets** (*why it works*), **Before & after**, **Gradients** (with 1-tap *Copy CSS*), **Icons**, **Motion (GIF)**, and **Links**.

### Settings, Languages, Theme & Storage Resilience
- **English & Bahasa Indonesia** (casual, natural copy) with live switching.
- **Light, Dark, and System** themes.
- **16 MB Free storage** with on-device image compression (**Balanced**, **Smaller files**, **Original** — preserves animated GIFs, strips EXIF/location, keeps screenshot text sharp, tracks before/after sizes).
- **Anti-lockout & offline resilience:** 10-second loading timeout with **Try again**, **Download my data** (cached backup), and **Sign out**; per-item fault isolation; failed edits kept on-device until retry succeeds.
- **Shared spaces (per-space):** Toggleable invite links (**No expiry**, 7 days, or 30 days) for a single space, author attribution, concurrent-edit conflict checks, and instant revocation when removing a member — keeping your other spaces, Home, and AI recap strictly private.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript 5.7, Vite 6, pure CSS tokens (`src/styles/`), `lucide-react`, `@fontsource-variable` |
| Backend & Realtime DB | Convex (`convex/` — separate tables per entity, file storage, real-time queries) |
| Authentication | Custom PBKDF2-SHA256 email/password + Google Identity Services (GIS), SHA-256 hashed 30-day sessions |
| Hosting | Cloudflare Pages (`beruang-d4h.pages.dev`) |
| Automated Tests | Node built-in test runner (`node --test tests/*.test.mjs`) |

---

## Local Development

```powershell
# 1. Install dependencies
npm install

# 2. Start Convex dev backend (terminal 1 — isolated dev deployment)
npm run convex:dev

# 3. Start Vite dev server (terminal 2)
npm run dev
```

Open `http://localhost:5173`.

### Useful Commands

```powershell
# Run all automated unit tests
node --test tests/*.test.mjs

# Type-check and build production bundle
npm run build

# Preview production build locally
npm run preview

# Deploy frontend only to Cloudflare Pages
npm run deploy:cf

# Deploy Convex backend + Cloudflare Pages together
npm run deploy
```

> **Note for existing production deployments:** After deploying Convex changes, run `npx convex run --prod admin:ensureFreePlan16Mb` once if your live Free plan row is still below 16 MB.

---

## Project Structure

```text
convex/
  schema.ts          # Database tables (spaces, thoughts, todos, canvasItems, drawings, connections, spaceMembers, spaceInvites, ...)
  auth.ts            # Email/password + Google Sign-In, session hashing, onboarding & profile mutations
  workspace.ts       # Auth-scoped workspace queries/mutations, migration, file management, safe link title action
  sharing.ts         # Per-space invite links (no expiry / 7d / 30d), member management, and revocation
  sharingRules.ts    # Pure access-control & conflict-detection helpers
  aiRecap.ts         # Optional Gemini AI (Recap, Find AI, Ask Bear), per-feature switches, usage analytics, caps
  aiRecapHelpers.ts  # Pure private-thought filtering, prompt fencing, and output validation
  aiGuard.ts         # Anti-coding, anti-jailbreak, and output-sanitizing guardrails
  plansHelper.ts     # Plan tiers, 16 MB default Free limits, test-account hard caps
  admin.ts           # Admin console queries/mutations & Free-plan 16 MB upgrade helper
  crons.ts           # 30-min cleanup for expired sessions, rate limits, and orphaned blobs

src/
  App.tsx            # Shell, routing (/, /share, /invite/:token, /admin), offline recovery, global Ctrl+V & Ctrl+K
  i18n/              # English & Bahasa Indonesia translations (translations.ts)
  store/             # WorkspaceContext, WorkspaceEdits (offline retry), PendingDeletes (timed Undo)
  components/        # HomeView, ThoughtsView, ThoughtEditor, CanvasView, MoodboardView, TodosView,
                     # ConnectionsView, ShareCaptureScreen, FirstOpenFlow, SettingsView, ShareSpaceDialog,
                     # VoiceCaptureButton, BearMascot, FindDialog, AdminView, LandingPage
  utils/             # imageCompress, colorPalette, homeResurface, thoughtsMigration, wikiLinks,
                     # shareTarget, boardMeta, bearStyle, theme, noteBlocks, canvasGeometry, safeUrl
  styles/            # Design tokens (light + dark), app.css, base.css, landing.css, signin.css, admin.css

public/
  manifest.webmanifest  # PWA manifest with Android Web Share Target (/share)
  sw.js                 # Network-first Service Worker (never caches stale app/API data)
  _headers              # CSP, HSTS, Permissions-Policy (microphone=(self)), cache rules
  _redirects            # SPA fallback

tests/               # Unit tests covering resilience, thoughts migration, share target, home resurfacing,
                     # wiki-links, board library, i18n/palette, sharing security, canvas, checklists, plans
```

---

## Security & Privacy Highlights

- Every Convex query and mutation verifies the session via `requireSessionUser` and scopes data strictly by `ownerId` (or explicit `spaceMembers` membership for a single shared space).
- Uploaded files are ownership-verified via `userFiles` (`by_storageId`) and checked against MIME type and size quotas on both client and server.
- Server-side link title previews block private/loopback/metadata IPs and enforce strict timeouts and byte limits.
- Strict Content Security Policy and security headers live in `public/_headers`.
- Never commit `.env.local` or secret keys.
