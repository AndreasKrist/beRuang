# Pricing Plans & Bear AI Limits Plan

Companion plan to [design-editor-roadmap.md](./design-editor-roadmap.md) (Phase 1.37 & Phase 7.02) and [design-system-and-handoff.md](./design-system-and-handoff.md) (Section 8). Planning only — no feature code, Convex schema changes, or deploys yet.

---

## 1. Problem & Goal

beRuang already has a customizable `plans` table (`convex/plansHelper.ts`, `convex/admin.ts`, `src/utils/planLimits.ts`), managed from the Admin Console. On production (`fiery-chinchilla-634`), the four seeded slugs (`free`, `bronze`, `silver`, `gold`) are already live with Indonesian display names and IDR prices (`Free`, `Kreatif Rp 14.900`, `Gokil Rp 39.000`, `Dewa Rp 74.900`).

However, **Bear AI limits sit completely outside `plans`** as hard-coded constants (`convex/aiRecap.ts`, `convex/bear.ts`, `convex/recall.ts`, `convex/recallHelpers.ts`). During live testing on Dec 20, the test account hit `"Your Bear AI usage limit has been reached. Nothing changed."` and exposed three UX/ops gaps:

1. **Zero visibility:** Neither Settings nor the Bear panel showed how many messages were used, how many remained, or when the counter resets.
2. **Ambiguous error:** `src/components/BearBatch.tsx` + `convex/bearChat.ts` collapsed personal monthly limits, app-wide monthly budgets, and Recall generation caps into one generic `limit` error code — the user couldn't tell if *their* quota or the *studio-wide* budget ran out.
3. **No admin lever on production:** Raising or resetting a user's AI limit, granting extra messages for the month, or adjusting the app-wide safety budget required editing code and redeploying.

**Goal:** Unify workspace quotas, Bear AI limits, Design System caps, and MCP access under each tier in `plans`; show clear usage and local reset times to users; and give admins safe, audited runtime controls in the Admin Console.

---

## 2. Current State Audit (Verified Against Code & Production)

| Area | Current Implementation | Gap |
|---|---|---|
| **Plans table** | `convex/schema.ts` + `convex/plansHelper.ts` (`FALLBACK_LIMITS`, `starterPlansSeed`). Prod currently has `Free` (Rp 0, 2 spaces, 16 MB), `Kreatif` / `bronze` (Rp 14.900, 40 spaces, 75 MB), `Gokil` / `silver` (Rp 39.000, 125 spaces, 250 MB), `Dewa` / `gold` (Rp 74.900, unlimited spaces, 1 GB). | No AI fields, no Design System / MCP fields. Note: seed defaults (`5/15/40/unlimited` spaces, `$0/$4/$9/$19`) differ from prod's live IDR edits. |
| **Ask Bear / Find AI** | `convex/aiRecap.ts` (`chargeInteractive`): hard-coded `40/user/mo` (`ai:chat:user:<monthKey>:<userId>`) and `300/app/mo` (`ai:chat:global:<monthKey>`). | Same 40/mo cap even for paying `Dewa` users; `bearChat.ts` folds both errors into `error: 'limit'`. |
| **Weekly Recap** | `convex/aiRecap.ts` (`prepareRecapInput`): hard-coded `8/user/mo` (`ai:user:<monthKey>:<userId>`) and `100/app/mo` (`ai:global:<monthKey>`). | Not tied to plan; no usage meter. |
| **Bear confirmed changes** | `convex/bear.ts` (~line 910): `if (!undo && plan.slug === 'free')` enforces `bear:daily:<userId>` at `20/day` (rolling 24h). | Hard-coded check on `plan.slug === 'free'` instead of a plan field (`aiChangesPerDay`). |
| **Recall** | `convex/recallHelpers.ts` (`RECALL_DAILY_CAP = 5` reviews/day); `convex/recall.ts` (`2` AI generations/day, `30/user/mo`, `300/app/mo`). | Not configurable per plan; generation limit folds into generic `limit`. |
| **Write rate limits** | `convex/workspace.ts` (`150/min`, test accounts `30/min` & `120/hr`); `convex/designs.ts` (`90/min`, test accounts `30/min`). | Sensible abuse protection, should stay documented alongside tier limits. |
| **Test account caps** | `TEST_ACCOUNT_HARD_CAPS` in `convex/plansHelper.ts` (`testing@testing.testing` or `isTestAccount: true`). | Covers workspace items only — does not yet clamp AI or Design System fields. |
| **Admin AI analytics** | `getAdminAiUsage` reads `aiUsageLogs` + hard-coded `caps`. | Read-only analytics; no reset counter, no per-user bonus/override, no audit log. |
| **Upgrade flow** | Manual WhatsApp (`+62 821-1150-8130`) / email (`andreaskrist2004@gmail.com`) via `contactLinks()` in `src/utils/planLimits.ts`; admin assigns `planId`. | Works well for early stage; needs clear downgrade behavior & expiry/note tracking. |

> **Subtle timing detail found in `rateLimits`:** `getMonthKey()` rotates to a new key (`YYYY-MM`) at `00:00 UTC` on the 1st of each month (`07:00 WIB` in Jakarta). Meanwhile `enforceRateLimit()` stores `resetAt = now + 31 days`, which is only used for GC/window expiry if the key didn't change. Because the key *does* change on the 1st at `00:00 UTC`, **actual monthly reset is always the 1st of next month at `00:00 UTC` (`07:00 WIB`)** — not `resetAt`. When displaying reset time to users, compute next month's 1st `00:00 UTC` for monthly keys and use `row.resetAt` for rolling 24h daily keys (`bear:daily:*`).

---

## 3. Tier Structure & Pricing Proposal

### Recommendation: Keep **4 tiers** (Free + 3 Paid), keep **IDR primary** with USD reference

Why keep all 4 tiers instead of cutting to 3:
- Production already has all 4 tiers configured and shown on the landing page with Indonesian-friendly names and prices (`Free`, `Kreatif`, `Gokil`, `Dewa`), and `formatAmount` already formats `IDR` (`Rp 14.900`) and `USD` (`$4`) cleanly.
- Having an entry-level **Kreatif (Rp 14.900 / ~$1.50–$2)** tier removes the psychological barrier in Indonesia (price of one iced coffee) for students/indie creators who just outgrow Free spaces or 40 Bear messages, while **Gokil (Rp 39.000 / ~$4–$5)** acts as the main designer/UI-UX tier (Design Systems + MCP) and **Dewa (Rp 74.900 / ~$9–$10)** serves power users / heavy archives.
- *Alternative if simpler is preferred:* Drop `Kreatif` and keep **3 tiers** (`Free`, `Pro / Gokil`, `Studio / Dewa`). See Open Question #1.

| Tier (`slug`) | Current Prod Name | Suggested IDR / mo | Suggested USD / mo (ref) | Target Persona |
|---|---|---|---|---|
| `free` | **Free** | **Rp 0** | **$0** | Trying beRuang: personal notes, 1 small design system, light Bear AI |
| `bronze` | **Kreatif** | **Rp 19.000** *(prod: Rp 14.900)* | **$2** *(or $3 intl)* | Students & solo makers needing more spaces, photos, and regular Bear AI |
| `silver` | **Gokil** *(Highlighted)* | **Rp 49.000** *(prod: Rp 39.000)* | **$5** *(or $7 intl)* | UI/UX & graphic designers using per-space Design Systems, Inspect, and MCP |
| `gold` | **Dewa** | **Rp 99.000** *(prod: Rp 74.900)* | **$10** *(or $15 intl)* | Heavy creative studios, large moodboard archives, high-volume Bear AI |

*(All prices remain live-editable in the Admin Console; the numbers above ensure comfortable Gemini + Convex margin even at 100% quota utilization — see Section 8.)*

---

## 4. Unified Limits Table (Per Tier)

`null` means **unlimited** (matching existing `plans` table conventions). Anti-abuse write throttles still apply to all tiers.

| Limit / Capability | Field Name (proposed) | Free (`free`) | Kreatif (`bronze`) | Gokil (`silver`) | Dewa (`gold`) | Test Hard Cap (`TEST_ACCOUNT_HARD_CAPS`) |
|---|---|---:|---:|---:|---:|---:|
| **Spaces** | `maxSpaces` | 5 *(prod: 2)* | 15 *(prod: 40)* | 50 *(prod: 125)* | `null` | 3 |
| **Photo storage** | `maxStorageMb` | 16 MB | 100 MB *(prod: 75)* | 300 MB *(prod: 250)* | 1024 MB (1 GB) | 16 MB |
| **Photos count** | `maxFiles` | 200 | 300 *(prod: 150)* | 800 *(prod: 500)* | `null` | 40 |
| **Max photo upload size** | `maxFileSizeKb` | 2048 KB (2 MB) | 2048 KB (2 MB) | 3072 KB (3 MB) | 5120 KB (5 MB) | 2048 KB |
| **Notes / Canvas / Commonplace** | `maxNotes` / `maxCanvasItems` / `maxCommonplace` | 300 each | 800 each | 2,500 each | `null` | 40 each |
| **Todos** | `maxTodos` | 400 | 1,000 | 3,000 | `null` | 40 |
| **Drawings / Connections** | `maxDrawings` / `maxConnections` | 600 each | 1,500 each | 4,000 each | `null` | 50 each |
| **Bear AI messages / mo** *(Ask Bear + Find AI)* | `aiMessagesPerMonth` | 40 | 200 | 600 | 1,500 | 20 |
| **Bear confirmed changes / day** | `aiChangesPerDay` | 20 | 100 | `null` | `null` | 10 |
| **Weekly AI recaps / mo** | `aiRecapsPerMonth` | 8 | 16 | 32 | `null` | 4 |
| **Recall reviews / day** | `recallReviewsPerDay` | 5 | 15 | 30 | `null` | 5 |
| **Recall AI generations / day** | `recallGenPerDay` | 2 | 5 | 10 | 20 | 2 |
| **Recall AI generations / mo** | `recallGenPerMonth` | 30 | 80 | 200 | 500 | 10 |
| **Design systems (per account)** | `maxDesignSystems` | 1 | 5 | `null` | `null` | 1 |
| **Tokens per design system** | `maxDesignTokens` | 50 | 200 | `null` | `null` | 30 |
| **Library components / system** | `maxLibraryComponents` | 10 | 50 | `null` | `null` | 5 |
| **MCP read access (`beruang-mcp`)** | `allowMcp` | `false` | `false` *(or `true`)* | `true` | `true` | `false` |
| **Workspace writes / min** *(anti-spam)* | code/rateLimit | 150/min | 150/min | 150/min | 150/min | 30/min (120/hr) |
| **Design writes / min** *(anti-spam)* | code/rateLimit | 90/min | 90/min | 90/min | 90/min | 30/min |
| **MCP reads / min** *(anti-spam)* | code/rateLimit | — | — | 60/min | 120/min | — |

> **Note on prod's `Kreatif` `maxFiles` anomaly:** Currently on prod, `Free` has `maxFiles: 200` and `maxFileSizeKb: 2048`, while `Kreatif` (`bronze`) still has the older seed values `maxFiles: 150` and `maxFileSizeKb: 1024` (lower than Free!). When rolling out this plan, ensure every paid tier is strictly `>=` Free on every limit.

---

## 5. Moving AI & Design System Limits Into `plans`

### 5.1 Schema Changes (`convex/schema.ts`)

Add optional fields to `plans` so existing rows never fail validation:

```ts
// Inside `plans: defineTable({ ... })`
aiMessagesPerMonth: v.optional(v.union(v.number(), v.null())),
aiChangesPerDay: v.optional(v.union(v.number(), v.null())),
aiRecapsPerMonth: v.optional(v.union(v.number(), v.null())),
recallReviewsPerDay: v.optional(v.union(v.number(), v.null())),
recallGenPerDay: v.optional(v.union(v.number(), v.null())),
recallGenPerMonth: v.optional(v.union(v.number(), v.null())),
maxDesignSystems: v.optional(v.union(v.number(), v.null())),
maxDesignTokens: v.optional(v.union(v.number(), v.null())),
maxLibraryComponents: v.optional(v.union(v.number(), v.null())),
allowMcp: v.optional(v.boolean()),
```

### 5.2 Backwards-Compatible Defaults (`convex/plansHelper.ts`)

`planDocToEffective(plan)` falls back cleanly for old plan rows where new fields are `undefined`:
- Look up tier-aware defaults by `plan.slug` (`free` / `bronze` / `silver` / `gold`), falling back to `FALLBACK_LIMITS` (Free defaults) for any custom slug.
- Extend `EffectivePlanLimits` and `TEST_ACCOUNT_HARD_CAPS` with all new fields; `applyTestAccountHardCaps` clamps every numeric cap (including `null`) and forces `allowMcp: false`.
- **Single source of truth:** `resolveEffectivePlanForUser(ctx, userDoc)` merges:
  1. Base plan (`user.planId` → or default plan → or `FALLBACK_PLAN`),
  2. Active per-user override (Section 7.1, if any and not expired),
  3. `applyTestAccountHardCaps` last (so test accounts can **never** escape hard caps even with a plan upgrade or override).

### 5.3 Enforcement Wiring

- **`convex/aiRecap.ts` → `chargeInteractive(ctx, user)`:**
  - Resolves effective limit: `effectiveLimit = plan.limits.aiMessagesPerMonth` + any monthly `bonusMessages` for `monthKey`.
  - If `effectiveLimit !== null`, checks `ai:chat:user:<monthKey>:<userId>` against `effectiveLimit`. On exceed, throws a structured error code `bear_limit_user` (with `{ used, limit, resetAtUtc }`).
  - Then checks app-wide budget `ai:chat:global:<monthKey>` against `appSettings` key `ai_budget_chat_global_month` (default `300`, editable by admin — recommend raising to `1500–3000` once paid users arrive). On exceed, throws a distinct error code `bear_limit_global` (with `{ resetAtUtc }`).
  - **Order matters:** Check personal limit first, or check global budget only without burning the user's personal slot when the global budget is already full! *(Fix bug in current `chargeInteractive`: currently if global fails, the user's personal counter was already incremented in the same mutation — actually Convex rolls back the entire mutation on throw, which is safe, so keeping both in one mutation preserves atomicity.)*
- **`convex/aiRecap.ts` → `prepareRecapInput`:** Same pattern using `plan.limits.aiRecapsPerMonth` (`recap_limit_user`) and `appSettings` `ai_budget_recap_global_month` (`recap_limit_global`).
- **`convex/bear.ts` → `decide`:** Replace `if (!undo && plan.slug === 'free')` with `if (!undo && plan.limits.aiChangesPerDay !== null)`. Enforce `bear:daily:<userId>` against `plan.limits.aiChangesPerDay`. On exceed, throw `bear_daily` with `{ used, limit, resetAt }`.
- **`convex/recall.ts`:** Read `plan.limits.recallReviewsPerDay` (instead of constant `RECALL_DAILY_CAP`), `recallGenPerDay`, and `recallGenPerMonth` via `resolveEffectivePlanForUser`. Distinguish `recall_daily_review_cap`, `recall_gen_user_limit`, and `recall_gen_global_limit`.
- **`convex/bearChat.ts`:** Preserve structured error metadata (`error`, `limitMeta: { scope, used, limit, resetAt }`) instead of collapsing everything matching `/monthly|budget|rate limit/i` into `'limit'`.

### 5.4 What Happens to the App-Wide Budget?

**Keep it as a cost circuit-breaker**, never remove it:
- Protects the studio owner's Gemini API key from surprise bills if traffic spikes or a bug loops.
- Store the ceiling in `appSettings` (`ai_budget_chat_global_month`, `ai_budget_recap_global_month`, `ai_budget_recall_global_month`) with safe code defaults (`300` / `100` / `300`), editable live in Admin Console → AI Usage.
- Alert the admin visually in Admin Console when global usage passes **80%**.
- Never blame the user when the global circuit-breaker trips — show a distinct studio-capacity message (Section 6.2).

---

## 6. Showing Usage & Reset Times to Users

### 6.1 Where Usage Appears

Add a lightweight read-only query `aiRecap:getUserAiUsage({ sessionToken, today })` returning:
```ts
{
  monthKey: string;
  monthlyResetAt: number; // UTC 1st of next month 00:00:00Z in ms
  messages: { used: number; limit: number | null; bonus: number; remaining: number | null };
  dailyChanges: { used: number; limit: number | null; remaining: number | null; resetAt: number | null };
  recaps: { used: number; limit: number | null; remaining: number | null };
  recallReviewsToday: { used: number; limit: number | null; remaining: number | null };
  globalBusy: boolean; // true only if app-wide chat budget is currently full (no raw app totals leaked!)
}
```
*(Privacy rule: never expose raw global counts like `78/300` to regular users — only a boolean `globalBusy` if full.)*

1. **Settings → Plan & Usage:**
   - Add a **Bear AI** usage section right below Spaces & Photo Storage, showing progress bars for:
     - Monthly Bear AI messages (`18 / 40 used · 22 left · Resets Jan 1, 07:00`)
     - Daily Bear changes (shown only when `limit !== null`: `4 / 20 today · 16 left`)
     - Weekly recaps (`2 / 8 this month`)
   - Include an **Upgrade plan** button (opens existing WhatsApp/email `contactLinks`) whenever any bar is ≥ 80% or full.
2. **Bear AI Panel (subtle footer/header pill):**
   - Show a quiet muted pill such as `22 left this month` (`Sisa 22 bulan ini`).
   - Switch to an amber warning style when ≤ 5 remaining, and a clear banner with local reset time + Upgrade CTA when at `0`.
3. **Limit Error Messages (inline in Bear / Find / Recap / Recall):**
   - Format `resetAt` in the browser's own time zone via `Intl.DateTimeFormat(lang === 'id' ? 'id-ID' : 'en-US', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })`.
   - Example for Jakarta (`Asia/Jakarta`, UTC+7): `2027-01-01T00:00:00Z` renders as **`1 Jan, 07.00`** (ID) / **`Jan 1, 7:00 AM`** (EN).

### 6.2 Exact EN & ID Copy

| Scenario | English (EN) | Bahasa Indonesia (ID) |
|---|---|---|
| **Settings meter — messages** | `{used} of {limit} Bear AI messages used ({remaining} left). Resets {resetTime}.` | `{used} dari {limit} pesan AI Beruang terpakai (sisa {remaining}). Reset {resetTime}.` |
| **Settings meter — unlimited** | `{used} Bear AI messages used this month (Unlimited).` | `{used} pesan AI Beruang terpakai bulan ini (Tanpa batas).` |
| **Bear panel pill** | `{remaining} left this month` | `Sisa {remaining} bulan ini` |
| **Bear panel pill — low (≤ 5)** | `{remaining} messages left · resets {resetTime}` | `Sisa {remaining} pesan · reset {resetTime}` |
| **Personal monthly Bear limit (`bear_limit_user`)** | `You’ve used all {limit} Bear AI messages on your {plan} plan ({used}/{limit}). Your counter resets on {resetTime}. Upgrade for more messages.` | `Kamu sudah memakai seluruh {limit} pesan AI Beruang di paket {plan} ({used}/{limit}). Kuota reset pada {resetTime}. Upgrade untuk kuota lebih besar.` |
| **App-wide Bear budget (`bear_limit_global`)** | `beRuang’s shared Bear AI capacity is full for now — this isn’t your personal limit. Nothing changed. It resets on {resetTime}, or contact the studio owner if you need access sooner.` | `Kapasitas AI Beruang bersama sedang penuh sementara — bukan batas pribadimu. Tidak ada perubahan. Kuota reset pada {resetTime}, atau hubungi pemilik studio jika butuh akses lebih cepat.` |
| **Daily Bear changes (`bear_daily`)** | `Your {plan} plan allows {limit} confirmed Bear changes per day ({used}/{limit} used). Nothing changed. Try again after {resetTime}, or upgrade for more.` | `Paket {plan} mendukung hingga {limit} perubahan Beruang terkonfirmasi per hari ({used}/{limit} terpakai). Tidak ada perubahan. Coba lagi setelah {resetTime}, atau upgrade paket.` |
| **Personal monthly Recap limit (`recap_limit_user`)** | `You’ve used all {limit} weekly recaps for this month ({used}/{limit}). Resets on {resetTime}.` | `Kamu sudah memakai seluruh {limit} ringkasan mingguan bulan ini ({used}/{limit}). Reset pada {resetTime}.` |
| **App-wide Recap budget (`recap_limit_global`)** | `The studio’s shared weekly recap budget is full for now. Resets on {resetTime}.` | `Kuota ringkasan mingguan bersama sedang penuh sementara. Reset pada {resetTime}.` |
| **Recall daily review cap (`recall_daily_review_cap`)** | `You’ve finished today’s {limit} Recall questions. Come back tomorrow for the next batch.` | `Kamu sudah menyelesaikan {limit} pertanyaan Ingat lagi hari ini. Kembali besok untuk sesi berikutnya.` |
| **Recall AI generation limit (`recall_gen_user`)** | `You’ve reached your Recall question generation limit ({used}/{limit}). Resets on {resetTime}.` | `Batas pembuatan pertanyaan Ingat lagi milikmu tercapai ({used}/{limit}). Reset pada {resetTime}.` |
| **Recall global budget (`recall_gen_global`)** | `Shared AI capacity for generating new Recall questions is full for now. Existing cards still work normally.` | `Kapasitas AI bersama untuk membuat pertanyaan Ingat lagi baru sedang penuh sementara. Kartu yang sudah ada tetap bisa dipakai.` |
| **Downgrade read-only write block** | `Your account currently has {used} {resource}, which is above your {plan} plan limit of {limit}. Nothing was deleted — remove items or upgrade to add new ones.` | `Akunmu saat ini memiliki {used} {resource}, melebihi batas paket {plan} ({limit}). Tidak ada data yang dihapus — hapus sebagian item atau upgrade untuk menambah yang baru.` |

---

## 7. Admin Controls on Production

All mutations below live in `convex/admin.ts` (browser-callable ones strictly guarded by `requireAdminUser` + `enforceRateLimit`; emergency CLI helpers as `internalMutation`).

### 7.1 Per-User Overrides (`userAiOverrides` table)

Instead of bloating `users`, add a small `userAiOverrides` table indexed by `by_userId`:
- `userId: v.id('users')`
- `aiMessagesPerMonthOverride: v.optional(v.union(v.number(), v.null()))` — custom monthly cap replacing the plan's cap for this user
- `bonusMonthKey: v.optional(v.string())` + `bonusMessages: v.optional(v.number())` — one-time extra messages for a specific UTC month (auto-expires when `monthKey` changes!)
- `aiChangesPerDayOverride: v.optional(v.union(v.number(), v.null()))`
- `expiresAt: v.optional(v.number())` — optional expiry timestamp for temporary boosts
- `note: v.optional(v.string())` — short admin memo (e.g. `"QA testing"`, `"Paid 1 mo BCA"`)
- `updatedBy: v.id('users')`, `updatedAt: v.number()`

**Security invariant:** Before applying any override in `resolveEffectivePlanForUser`, check `isRestrictedTestAccount(userDoc)`. Restricted test accounts (`testing@testing.testing` or `isTestAccount: true`) can **never** hold admin rights and can **never** exceed `TEST_ACCOUNT_HARD_CAPS` via plan assignment or overrides.

### 7.2 Resetting a User's Counter (Admin UI + CLI)

- **Admin Console → AI Usage tab (per-user row actions):**
  - **Reset AI counters:** deletes only that user's current-month `rateLimits` rows (`ai:chat:user:<monthKey>:<uid>`, `ai:user:<monthKey>:<uid>`, `bear:daily:<uid>`, `ai:recall:*:<uid>`). Requires a confirmation click showing current counts.
  - **Grant +20 / +50 / custom bonus messages this month:** patches `userAiOverrides.bonusMessages` for current `monthKey`.
  - **Set custom monthly limit:** patches `aiMessagesPerMonthOverride`.
- **App-wide safety budget controls (Admin Console → AI Usage header):**
  - Editable inputs for `Chat global / mo`, `Recap global / mo`, `Recall global / mo` stored in `appSettings`, plus a separate **Reset global counter** action behind a two-step warning modal (never bundled with a single-user reset!).
- **CLI fallback (`internalMutation`):** `admin:resetAiCountersForEmail({ email, includeGlobal })` for emergencies when the admin UI isn't open.

### 7.3 Admin Audit Log (`adminAuditLogs` table)

Every sensitive admin write appends an immutable row to `adminAuditLogs` (indexed by `by_createdAt` and `by_targetUserId`):
```ts
adminAuditLogs: defineTable({
  actorUserId: v.id('users'),
  actorEmail: v.string(),
  action: v.string(), // e.g. 'plan.update', 'user.assign_plan', 'ai.reset_user', 'ai.reset_global', 'ai.set_override', 'ai.set_global_budget'
  targetUserId: v.optional(v.id('users')),
  targetEmail: v.optional(v.string()),
  targetPlanId: v.optional(v.id('plans')),
  beforeJson: v.optional(v.string()),
  afterJson: v.optional(v.string()),
  reason: v.optional(v.string()),
  createdAt: v.number(),
}).index('by_createdAt', ['createdAt']).index('by_targetUserId', ['targetUserId'])
```
Shown as a collapsible "Recent Admin Activity" feed (last 50 entries) inside Admin Console.

---

## 8. Upgrade & Downgrade Flow

### 8.1 Current Manual Upgrade Flow (Keep for Early Stage)

1. User clicks **Upgrade** in Settings, Landing page, or a limit banner → opens pre-filled WhatsApp (`wa.me/6282111508130`) or email (`andreaskrist2004@gmail.com`) via `contactLinks()` containing their account email, current plan, and desired tier.
2. Developer confirms payment (e.g. QRIS / BCA transfer for IDR, Wise/PayPal for USD).
3. Admin opens **Admin Console → Users**, assigns the new `planId`, optionally enters a renewal date/memo (`planExpiresAt` / `billingNote`), and logs the change automatically in `adminAuditLogs`.
4. Effective limits take effect **immediately** via Convex live query — no sign-out required.

### 8.2 When to Add a Payment Gateway

Do **not** build payment gateway infrastructure yet (zero credit card / zero fixed cost philosophy, and manual fulfillment takes <1 minute at small volume).
- **Trigger to build automated billing:** ~15–20 recurring paying subscribers/month, or when international self-serve signups start converting.
- **Recommended gateways when ready:**
  - **Indonesia (IDR — QRIS, GoPay, OVO, Virtual Account):** Midtrans or Xendit (per-transaction fee, no monthly fixed fee).
  - **Global (USD — card, handles Merchant-of-Record tax):** Polar (`@convex-dev/polar`) or Lemon Squeezy / Paddle.

### 8.3 Downgrade Behavior (Zero Data Loss)

When a user moves from a higher tier to a lower tier (e.g. `Gokil` → `Free`) and already has more resources than the lower tier allows (e.g. 12 spaces when Free allows 5, or 80 MB photos when Free allows 16 MB, or 80 tokens when Free allows 50):
- **Never delete or hide existing user data.** Every space, note, photo, design, token, and component remains readable, editable (in-place), and exportable (JSON backup / CSS / PNG).
- **Block only net-new creation / uploads** that would keep usage above the new limit (e.g. creating a 13th space, uploading another photo, adding a 51st token, creating a 2nd design system).
- **Bear AI counters:** If the user already sent 60 messages this month on `Gokil` and downgrades to `Free` (40/mo), `60 >= 40` immediately blocks further Bear messages until next month's reset (or re-upgrade), with the clear `used/limit` message.
- **MCP tokens:** If downgrading to a plan with `allowMcp: false`, existing PATs remain listed in Settings (marked `"Paused — requires Gokil+"`) and Convex HTTP endpoints reject them with HTTP `403` (`plan_upgrade_required`).

---

## 9. Cost Model (Grounded in Live Production `aiUsageLogs`)

Measured from all 70 non-blocked production calls on `fiery-chinchilla-634` (`2026-12`):

| Feature | Prod Calls | Avg Prompt Tokens | Avg Output Tokens | Avg Total | Model Used |
|---|---:|---:|---:|---:|---|
| `bear_chat` (per LLM call) | 53 | 1,020 | 53 | 1,073 | `gemini-3.5-flash-lite` (100%) |
| `recap` | 6 | 664 | 248 | 912 | `flash-lite` (100%) |
| `recall` | 8 | 485 | 86 | 571 | `flash-lite` (100%) |
| `find` | 3 | 719 | 81 | 799 | `flash-lite` (100%) |

**Effective tokens per user-facing Bear message:** Tool-calling chats (`search_notes` + answer, or `start_recall`) make 1–2 Gemini calls per user message (avg ~1.5 calls → **~1,600 prompt + ~120 output tokens**; conservative planning estimate: **2,000 prompt + 200 output tokens**).

### Unit Cost Estimate (at Rp 16.000 / USD)

| Model Scenario | Input / 1M | Output / 1M | Est. Cost / Bear Message | Est. Cost / Recap | Est. Cost / Recall Gen |
|---|---:|---:|---:|---:|---:|
| **Primary (`flash-lite`)** | ~$0.10 | ~$0.40 | **~$0.00028** (~Rp 4,5) | ~$0.00017 (~Rp 3) | ~$0.00009 (~Rp 1,5) |
| **Fallback (`flash` 100%)** | ~$0.30 | ~$2.50 | **~$0.00110** (~Rp 18) | ~$0.00082 (~Rp 13) | ~$0.00036 (~Rp 6) |
| **Blended (85% lite / 15% flash)** | — | — | **~$0.00040** (~Rp 6,5) | ~$0.00027 (~Rp 4,5) | ~$0.00013 (~Rp 2) |

### Worst-Case Monthly AI Cost (100% Quota Burn) vs Suggested Price

| Tier | Suggested Price | Max Messages + Recaps + Recall Gen | Blended AI Cost (100% burn) | Worst-Case `flash` Cost | Gross Margin (Blended) |
|---|---:|---|---:|---:|---:|
| **Free** | Rp 0 | 40 msg + 8 recap + 30 recall | ~Rp 360 (~$0.022) | ~Rp 1.000 (~$0.06) | Free acquisition cost (~$0.02/active user) |
| **Kreatif** | Rp 19.000 | 200 msg + 16 recap + 80 recall | ~Rp 1.530 (~$0.10) | ~Rp 4.300 (~$0.27) | **~92%** (even at 100% burn) |
| **Gokil** | Rp 49.000 | 600 msg + 32 recap + 200 recall | ~Rp 4.450 (~$0.28) | ~Rp 12.400 (~$0.78) | **~91%** (even at 100% burn) |
| **Dewa** | Rp 99.000 | 1,500 msg + 60 recap + 500 recall | ~Rp 11.000 (~$0.69) | ~Rp 30.800 (~$1.93) | **~89%** (even at 100% burn) |

**Takeaway:** Even if a user burns 100% of every AI quota on the fallback `flash` model, margins stay ~70–90%+. At realistic average utilization (30–50% of cap), AI cost is under **Rp 5.000 / user / month** even on `Dewa`, leaving plenty of room for Convex bandwidth/storage if the app grows beyond Convex's free tier. *Note: Keep `Dewa` monthly Bear messages capped (e.g. `1,500`, not `null`) to prevent automated abuse from turning unlimited AI into unbounded Gemini spend.*

---

## 10. Phases, Risks & Verification

### Phases

1. **Phase 1 — Plan-Backed AI Limits & Error Differentiation (Backend + Copy):**
   - Add optional AI & Design System limit fields to `plans` schema, `plansHelper.ts` defaults, `TEST_ACCOUNT_HARD_CAPS`, and Admin Console plan editor.
   - Wire `chargeInteractive`, `prepareRecapInput`, `bear:decide`, and `recall` through `resolveEffectivePlanForUser`.
   - Move app-wide budgets to `appSettings` (with code defaults).
   - Separate `bear_limit_user` vs `bear_limit_global` vs `bear_daily` vs `recall_*` error codes with exact EN/ID messages and local reset timestamps.
2. **Phase 2 — User-Facing Usage Visibility:**
   - Add `aiRecap:getUserAiUsage` query.
   - Show Bear AI usage meters + local reset time + Upgrade CTA in **Settings → Plan & Usage** and a subtle remaining pill in the **Bear AI panel**.
3. **Phase 3 — Production Admin Controls & Audit Log:**
   - Add `userAiOverrides` and `adminAuditLogs` tables.
   - Add Admin Console actions: reset user AI counters, grant monthly bonus messages, set custom user limit, edit app-wide safety budgets, view audit log.
   - Enforce `isRestrictedTestAccount` clamp on all override paths.
4. **Phase 4 — Design System & MCP Plan Enforcement:**
   - Plug the Phase A Design System config object (`src/design/` + `convex/spaceDesignSystems`) directly into `plan.limits.maxDesignSystems` / `maxDesignTokens` / `maxLibraryComponents` / `allowMcp`.
   - Add soft-block downgrade notices (never delete user data).

### Key Risks

- **Migration drift on existing prod `plans` rows:** Prod already has custom `Kreatif`/`Gokil`/`Dewa` rows without the new fields → mitigate by making all new fields `v.optional(...)` in `convex/schema.ts`, providing slug-aware fallbacks in `planDocToEffective`, and adding an idempotent backfill `internalMutation`.
- **Resetting global counter accidentally:** Admin clicking reset on a user could accidentally wipe the studio-wide budget → mitigate by keeping global reset as a completely separate button + confirmation dialog (and `includeGlobal: false` by default on CLI).
- **Unlimited AI abuse:** Making `aiMessagesPerMonth: null` on a paid plan lets one compromised account drain the Gemini API key → mitigate by giving `Dewa` a generous numeric cap (`1,500/mo`) plus keeping the global safety budget active.
- **Time-zone confusion:** Saying "resets on the 1st" without a time confuses Jakarta users at 00:05 WIB (when UTC is still the 31st) → mitigate by always passing UTC epoch ms and formatting in the user's browser time zone (`1 Jan, 07.00`).
- **Test account privilege escalation:** An admin override accidentally lifting `testing@testing.testing` above hard caps → mitigate by running `applyTestAccountHardCaps` as the **final** step in `resolveEffectivePlanForUser`, after overrides.

### Test & Verification Approach

- **Pure `node:test` unit tests (`tests/plan-limits.test.mjs`):**
  - `planDocToEffective` defaults on legacy rows missing new fields; `applyTestAccountHardCaps` clamps `null` and overrides; `nextMonthlyResetUtcMs` edge cases (Dec → Jan year rollover, leap year Feb); EN/ID key parity for all new limit messages.
- **`convex-test` integration tests:**
  - `chargeInteractive` returns `bear_limit_user` when personal cap hits vs `bear_limit_global` when global cap hits (without burning user slot on global failure).
  - `bear:decide` enforces `aiChangesPerDay` per plan (`20` on Free, `null` on Gokil/Dewa).
  - Admin override (`bonusMessages` for `monthKey`) raises limit only for that month and auto-expires next month.
  - Non-admin calling any reset/override/audit mutation is rejected; `isRestrictedTestAccount` cannot bypass `TEST_ACCOUNT_HARD_CAPS`.
  - Downgrade keeps existing data intact while blocking net-new creates above the lower cap.
- **UI verification (real browser, 1440px & 390px, light/dark):**
  - Settings usage meters, Bear panel remaining pill, distinct EN/ID error messages with local reset time, Admin Console reset + audit log flow.

---

## 11. Open Questions for Dohar

1. **Keep 4 tiers (`Free / Kreatif / Gokil / Dewa`) or simplify to 3 (`Free / Pro / Studio`)?**
   - *Suggested answer:* Keep **4 tiers** (`Free`, `Kreatif`, `Gokil`, `Dewa`) since they are already live on production and `Kreatif` gives Indonesian users an easy low-friction first upgrade.
2. **Keep current prod IDR prices (`Rp 14.900 / 39.000 / 74.900`) or nudge up to `Rp 19.000 / 49.000 / 99.000` once Bear AI + Design Systems + MCP are bundled?**
   - *Suggested answer:* Keep `Rp 14.900 / 39.000 / 74.900` as launch/early-bird prices while building audience (Gemini `flash-lite` margin is still >85% even at `Rp 14.900`), then adjust later in the Admin Console once MCP & full Design Systems ship.
3. **Should `Kreatif` (lowest paid tier) include read-only MCP access, or reserve MCP for `Gokil` and `Dewa`?**
   - *Suggested answer:* Reserve MCP for **`Gokil` and `Dewa`** — it creates a clear reason for developers/designers using Claude Code to choose the highlighted middle tier.
4. **Confirm Free plan Design System caps (`1` design system, `50` tokens, `10` components) — still happy with those numbers before Phase 4 enforces them?**
   - *Suggested answer:* Yes — `1` design system, `50` tokens, `10` components is enough to build a real starter screen on Free while encouraging multi-project designers to upgrade.
5. **What should the default app-wide monthly Bear AI safety budget be raised to once paid users join (currently `300`)?**
   - *Suggested answer:* Keep `300` during closed testing, then raise to **`2,000`** via Admin Console once the first paid subscribers onboard (~$0.80 blended / ~$2.20 worst-case Gemini spend per month).
6. **Should `Dewa` have a high numeric cap (`1,500` Bear messages/month) or `null` (unlimited) with fair-use throttling?**
   - *Suggested answer:* Use **`1,500/month`** (generous ~50 messages/day) instead of `null` so a single runaway script cannot blow the Gemini key; admins can always grant extra messages on request.
7. **Fix `Free` vs `Kreatif` prod quota mismatch (`Free` currently has `200` photos / `2 MB` while `Kreatif` has `150` photos / `1 MB`)?**
   - *Suggested answer:* Yes — bump `Kreatif` to at least `300` photos and `2 MB` per photo in the Admin Console so every paid tier is strictly better than Free.
