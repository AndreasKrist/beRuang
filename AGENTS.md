<!-- BEGIN:convex-agent-rules -->

## This is NOT the Convex you know

<!-- prettier-ignore -->
This version of Convex may differ from your training data: APIs, conventions and
recommended components may all have changed. Before writing any Convex code,
read `node_modules/convex/docs/what-to-use-when.md` first, then the relevant
guide in `node_modules/convex/docs/`. They match the installed version.

<!-- prettier-ignore -->
If your user has no Convex account, `npx convex dev` runs a backend on this
machine only. To put the app online without an account, follow
`node_modules/convex/docs/auth.md`.

`npx convex dev` adds this block back if it's removed, so commit it with your
work.

<!-- To turn this off, run npx convex ai-files disable. -->
<!-- END:convex-agent-rules -->


## beRuang Deployment & Project Guide (For Future Agents)

- **Live domains** (one build serves all of them; `src/utils/routes.ts` picks the surface from the hostname):
  - `https://getberuang.com` and `https://www.getberuang.com`: marketing landing page
  - `https://app.getberuang.com`: main workspace app
  - `https://design.getberuang.com`: Design Editor and public `/design-share/:token` links
  - `https://admin.getberuang.com`: Admin Console
  - `https://beruang-d4h.pages.dev/` and `http://localhost:5173`: everything on one origin, for previews and local dev
- **Sign-in across subdomains:** a shared `.getberuang.com` cookie with a `localStorage` fallback (`src/utils/sessionStorage.ts`).
- **www and missing build files:** `functions/_middleware.js` (a Pages Function, deployed with the site) sends `www.getberuang.com` to `getberuang.com` with a 301, and answers 404 without caching for a missing `/assets/*` file. Keep `/assets/*` out of the `exclude` list in `public/_routes.json`: without that check, a request during a deploy can leave the app's page in Cloudflare's cache in place of a script, for a year.
- **Signing out** visits `/signout` (`signout.html`, `src/signout.ts`) on every subdomain, because each one can only clear its own storage. The rules are in `src/utils/deviceData.ts`.
- **Text in two languages:** app text in `src/i18n/translations.ts`, editor text in `src/design/words.ts`. `{count|item|items}` picks the word for a number. The server answers in English; its Indonesian texts are in `src/i18n/serverMessages.ts`, and a test fails when one is missing.
- **Notes, tasks and cards are read in parts.** `convex/workspaceRows.ts` has one query per kind, and the app asks for each kind in stretches of creation time (`src/store/workspaceParts.ts`), so a save makes the server read about 25 KB instead of the whole account. Never subscribe to `workspace:getWorkspace`: it is only for copies over HTTPS and old tabs. `tests/live/workspace-usage.test.mjs` fails when a save gets expensive again. Limits of a plan are checked with `countForNew` (`convex/ownedCounts.ts`), never by collecting all rows.
- **Unsent changes** live in `WorkspaceEdits` and, until the server has them, in `localStorage`; the next visit sends them. A new kind of item needs `remember` and `arrived` there. How notes and tasks work and what could come next: `design/daily-use.md`.
- **A task changed in two places:** tabs send `upsertTodo` what they changed (`edit`), and `src/utils/taskMerge.ts` leaves the rest as the server has it. A new field of a task belongs in its `TASK_FIELDS`. `todos.updatedAt` is the version of a task: set it with `nextStamp` on every change, or undoing a change of Claude overwrites newer words.
- **Trying things by hand:** `node tests/play.mjs` starts the app with a backend on this computer only. `npx convex dev` uses the cloud dev deployment of `.env.local`.
- **Tasks:** days and times are the person's own (`YYYY-MM-DD`, `HH:MM`). `src/utils/taskText.ts` reads them from words and `src/utils/repeat.ts` holds the rules of repeating, shared by app, server and Bear. The next one of a repeating task is made by `followRepeat` in `convex/workspace.ts`.
- **Pickers and menus** outside the design editor use `Popover` or `Menu` (`src/components/Popover.tsx`): at their button from 768 px, a sheet from the bottom below that. Times are written with `src/utils/clock.ts` and typed in `TimeField`, never in a time field of the browser. More in `design/daily-use.md`.
- **Emails** go through `convex/mail.ts`. The optional morning email (`convex/morningMail.ts`) is off by default and only for confirmed addresses.
- **Account emails** (`convex/authEmail.ts`) need `RESEND_API_KEY` in Convex; `RESEND_FROM` and `APP_URL` are optional. Without the key the app shows these features as unavailable. People who sign up with a password must open the link in the email first: `users.mustConfirmEmail` makes `requireSessionUser` refuse them until then, and accounts never confirmed are deleted after 7 days. Google sign-ins and accounts from before this rule are not affected. Public sign-in functions also need `limitByNetwork` (`convex/rateLimit.ts`), and failures that must count are returned, not thrown, because throwing undoes the count.
- **Admin Console and roles:** `role: 'admin'` is a full admin. Anyone else can get a custom role (`adminRoles`, `users.customRoleId`) with permissions from `convex/adminPermissions.ts`. Every console function checks `requirePermission` or `requireAdminUser`, changes an account only after `loadManagedUser`, and writes to the log with `logAdmin`. Only full admins give out roles and change emails, and a role never works on admins, on other people with a role, or on its own holder. Suspending sets `users.suspendedAt`, which `requireSessionUser` refuses. Deleting an account runs `adminUsers.purgeAccount`: a new table with user data must be added to its `OWNED` list.
- **Hosting:** Cloudflare Pages project `beruang` (production branch: `main`). Do NOT use `wrangler deploy` (Workers) or `@cloudflare/vite-plugin` — this is a static Vite SPA deployed via `wrangler pages deploy dist`.
- **Backend & Real-Time DB:** Convex (`fiery-chinchilla-634.convex.cloud` in prod via `.env.production`, `groovy-horse-722.convex.cloud` in dev via `.env.local`).

### How to Deploy Updates
1. **Frontend-only changes (`src/`, `public/`, `index.html`):**
   ```powershell
   npm run deploy:cf
   ```
2. **Backend (`convex/`) + Frontend changes (or anytime you're unsure):**
   ```powershell
   npm run deploy
   ```
   *(Runs `convex deploy --yes` -> `tsc -b && vite build` -> `wrangler pages deploy dist --project-name beruang --branch main`.)*

### Non-Negotiable Rules
- Every Convex query/mutation in `convex/workspace.ts` must verify auth via `requireSessionUser` and scope queries strictly by `ownerId` indexes (`by_ownerId`, `by_owner_clientId`, `by_owner_spaceId`, `by_storageId`).
- Keep `public/_headers` (CSP + security headers) intact. The extra rules for `/design-share/*` and `/invite/*` keep Cloudflare Web Analytics away from addresses that hold a secret; a new page with a secret in its path needs the same.
- Keep `public/_redirects` as only `/* /index.html 200`. Never add rules for `/privacy` or `/terms`: Cloudflare Pages already serves `public/privacy.html` and `public/terms.html` at those paths, and a rewrite causes `ERR_TOO_MANY_REDIRECTS`.
- Everything Claude can change goes through `changes()` in `convex/claudeChanges.ts`: scope `beruang.write`, the switch in Settings (`src/utils/claudeMay.ts`) checked on the server, own spaces only, and one `claudeActions` row for each item so that it can be undone. These tools never delete, never replace words the person wrote, don't do the same thing twice, never fetch an address, and are measured in `tests/live/claude.test.mjs`. Details: `docs/claude-connector.md`.
- **What is said to Claude** is written once, in `src/utils/claudePrompt.ts`, for the buttons in the app (`AskClaude`) and for the prompts in Claude's own menu (`convex/mcp.ts`). The plan of a day (`convex/dayPlans.ts`) never changes the tasks in it.
- **Kept prompts** are thoughts with the tag `prompt`; `thoughts.isPrompt` follows the tag wherever tags are saved. A tab also sends what a thought said before it was edited (`bodyWas`), so that what Claude added to its end stays.
- The text about someone and the briefs of spaces (`claudeContext`) only change when the person writes there or accepts a suggestion (`claudeContext:decide`). No tool of Claude may write them.
- Never commit `.env.local` or Google `client_secret_*.json` files. `.env.production` only holds public `VITE_*` values.

### Design Editor (`src/design/`)
- **Designs are edited live.** Small changes go through `convex/designLive.ts` and the full copy in `designParts` lags behind, so anything that reads a design must apply its `ops` too (`assemble()` in `src/design/live.ts`). Rules and reasons: `design/realtime-editing.md`.
- **Database I/O is limited** (1 GB a month on Convex's free plan) and live editing is what uses it. Keep the `designs` row small: pictures go in `designCovers`, other big data in a table of its own. `tests/live/usage.test.mjs` measures it on a real backend and fails when it grows.
- **Who may open or change a design** is decided only in `convex/designAccess.ts` (`reachDesign`): owner, space member, or a signed-in person with a share link that allows it.
- **Two people at once:** `npm run test:live` (part of `npm test`) starts a throwaway Convex backend on this computer (`tests/live/backend.mjs`) and edits one design from two accounts in two browsers. All Chrome tests go through `tests/run-browser.mjs`, which builds the app once; add words to pick files (`node tests/run-browser.mjs coedit`). Extend it when live editing changes.
- **Branches** are rows in `designs` with `branchOf` set (`convex/designBranches.ts`). Anything that lists or counts designs must leave them out, `reachDesign` decides who gets in, and their size (`branchBytes`) counts towards storage through `convex/storageUse.ts`.
- **Imports** (`webImport.ts`, `figmaImport.ts`): pasted HTML is only laid out in a sandboxed frame without `allow-scripts`, and a Figma token goes from the browser to `api.figma.com` only. Never send it to Convex, store it or log it.
- **Saved exports** (`convex/designExports.ts`) are files anyone with the link can open. Only people of the space may list or delete them, and deleting the design takes them along.
- **New layers** get their frame from `src/design/spot.ts` and `model/place.ts` and their looks from `model/defaults.ts`; don't pick a parent or a color anywhere else.
- **Accessibility:** `npm run test:a11y` checks every panel with axe-core in Chrome or Edge (part of `npm test`). Give new controls a label and keep them reachable by keyboard; new windows use `useModal`. Details and the manual checklist: `design/ACCESSIBILITY.md`.
- **Free photos** come from Wikimedia Commons through `convex/stockPhotos.ts`, CC0 and CC BY only; "Modern" is its Unsplash files. `PEXELS_API_KEY` in Convex is optional and puts Pexels first. New assets and packages go in `design/THIRD_PARTY_ASSETS.md`.
- Status and what to build next: `design/design-editor-roadmap.md`. Update its marks whenever a feature changes.
- How finished features could still grow, ideas from Figma, a code map and the rules to keep: `design/design-editor-improvements.md`. Read it when asked to improve or extend the editor. It is background knowledge, not approved work.
