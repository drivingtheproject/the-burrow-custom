# The Burrow — AI Agent Operating Manual (`AGENTS.md` / `CLAUDE.md`)

Welcome! When you open **Claude Code**, **OpenAI Codex**, **Cursor**, or **Antigravity** in this repository, this file is loaded automatically (`CLAUDE.md` is a symlink to `AGENTS.md`).

The Burrow is a local-first, self-hosted family command center and 1920×1080 kitchen wall dashboard built with **Bun + TypeScript**, **React + Vite**, and **SQLite (`bun:sqlite`)**. It runs on any computer, NAS, Docker host, VM, or Raspberry Pi and opens on any iPad, tablet, browser, or touchscreen monitor.

Follow the six sections below whenever you customize this repository for a family, draw their house floorplan, swap integrations, or build new modules.

---

## 1. Architecture: Shared Content, Per-Person State

The one load-bearing idea across the entire database is: **shared household content, per-person interaction state.**

- **The Remembrall (`scriptorium`)**: `notes` and `cards` are shared (one row per memory verse, quote, or flashcard for the whole family), while `verse_state` and `review_state` are keyed by `(note_id, user_id)` / `(card_id, user_id)`. Every person carries an independent FSRS-6.0 spaced-repetition schedule over the same shared material.
- **Tasks & Household Coins (`tasks`)**: task definitions (`tasks_tasks`) and chore zones are shared across the household, while task completion marks (`tasks_events`) and the coin ledger (`tasks_koin`) are append-only per person. Coin rows are immutable (enforced by SQLite triggers); a child's balance is always `SUM(amount)` over their `tasks_koin` rows, never a mutable column.
- **The Owlery (`owlery`)**: `owlery_letters` and the kitchen wall's finger-drawn Note Board (`owlery_note_sheets`) are shared household surfaces with per-recipient mail delivery.
- **Groceries & Tonight's Dinner (`grocery`)**: shared shopping list items (`grocery_items`) plus one shared dinner line per house day (`grocery_dinners`).
- **The Calendar (`calendar`)**: shared household schedule (`calendar_events`) and durable countdowns (`calendar_countdowns`, `calendar_countdown_hidden`), with automatic 60-day birthday and holiday countdowns.
- **Pensieve & The Daily Burrow (`pensieve`)**: On-This-Day family photo memories, face rings (`pensieve_faces`), and the Harry Potter–style moving-photo front page (`The Daily Burrow`).
- **The Marauder's Map (`map`)**: two-floor interactive SVG house floorplan (`server/modules/map/rooms.ts`, `server/modules/map/plan-v2.ts`, `client/public/map/plan/rooms/<id>.svg`), room candles (lights), house spells (`map_spells`), timers, and header weather.
- **Music (`music`)**: shared household favorites (`music_hearts`) and per-person default speakers (`music_home_speakers`).

### Configurable Family Profile & Zero-Key Demo Mode

- **Personal Family Profile (`data/family.local.json`) vs. Demo Defaults (`data/family.json`)**: `data/family.json` ships the tracked demo family (`houseName`: `"The Burrow"`, `dailyTitle`: `"The Daily Burrow"`, `coinName`: `"Burrow Koin"`, and sample members). When customizing for a real family, **always write personal family rosters to `data/family.local.json`** (which is gitignored and preferred automatically by `server/seed.ts` so public GitHub forks never commit real children's names, birthdays, or PINs!). After writing `data/family.local.json`, run `bun run reset-family --yes` to checkpoint WAL frames, archive any existing `var/burrow.sqlite`, and reseed cleanly (avoiding append-only `tasks_koin` trigger conflicts).
- **Simple setup: the house admin (`server/family/house-admin.ts`)**: every house has one setup account, `admin`, marked `users.house_admin = 1` (core migration 014, at most one row). It is a Keeper for every permission (role `admin`) and **not one of the family**: every roster the family or the wall sees must leave it out, with `isFamilyMember(user)` (auth.ts) in code or `house_admin = 0` beside `role <> 'guest'` in SQL. It cannot be archived, deleted or demoted (409). `bun run seed` on a new house seeds only it (password `admin123`) plus the shared content; `--demo` adds the demo family, and a `family.local.json` roster is seeded as before. `server/index.ts` makes it at boot if missing: `admin123` only for a house with nobody in it, otherwise no password until a Keeper sets one. `reset-family` and *start fresh* carry it (same id and password). It travels in `people.md` as `<!-- house-admin: 1 -->`. The desk's Setup shows *First steps* (`client/src/screens/SetupStart.tsx`) until its password is changed and a family member exists; signing in as it lands on `/admin#setup`.
- **From the Keeper's Desk instead (Setup, M3)**: a Keeper can do the same without a shell. *Add a person* (`POST /api/admin/people/onboard`, `server/family/onboard.ts`) creates a person with their password, wall PIN, Burrow Koin earning, decks and home speaker in one all-or-nothing transaction. *Archive* is the existing disable. *Delete for good* (`server/family/removal.ts`) works only when every row naming the person is setup, not history. *Start fresh* (`server/family/fresh-start.ts`) writes `family.local.json` beside the database and a `fresh-start.json` marker; the next boot (`server/family/fresh-boot.ts`, run by `server/index.ts`) runs the same archive-and-reseed as `reset-family`, keeping the requesting Keeper, desk settings and secrets.
- **In-Memory Demo Providers**: when `.env` credentials for Google Calendar, Immich, Home Assistant, or Music Assistant are unset, each module falls back independently to an in-memory demo provider so `/panel` and `/` work out of the box in 30 seconds.
- **Hard Rule for Demo Providers**: demo providers must **never** write fake events, photos, or smart-home states into durable SQLite tables. They compute and serve demo responses in memory only, so setting a live `.env` key switches that single integration to live data cleanly.

### Settings the Keeper's Desk Can Change (`server/settings/registry.ts`)

- **One registry, by environment name**: every configuration value the Keeper's Desk can show (house names, timezone, Home Assistant, Immich, Music Assistant, Google Calendar, AI keys, Pat, wall networks) is declared once in `server/settings/registry.ts` under its `BURROW_*` name. Integrations keep reading `process.env` as before; `server/settings/overlay.ts` lays the desk's values over `process.env` at boot (`server/settings/boot.ts`, before the app is imported) and after every save.
- **Precedence**: a value saved at the desk wins, then the environment (`.env`, Docker, systemd), then the code's default. Saving a blank value deliberately covers an environment value (turns an integration off); `POST /api/admin/settings/:key/reset` gives the environment back. Boot-level keys (`envOnly`: host, port, DB path, trust-proxy, allowed hosts) are shown read-only and never written.
- **Adding a new environment variable**: add a `SettingDef` to `SETTINGS` (group, kind, `applies: 'live' | 'restart'`); read it from `process.env` at the moment you need it, not at import time, so `live` settings really are live. `test/settings.test.ts` fails if a registered key is read nowhere in `server/`.
- **Secrets**: `kind: 'secret'` values are sealed with AES-256-GCM into `settings_secrets` using the key file `settings.key` beside the database (mode 600). They are write-only: no API answer, audit row, log line, or export carries one. Back up `settings.key` with the database, or re-enter the secrets after a restore.
- **Home Assistant and voice (Setup, M4)**: `server/admin-home.ts` tests an address and token without saving them (`POST /api/admin/home-assistant/probe`, which also lists weather, script and media_player entities for the desk's pickers), and sets up Pat in one press (`POST /api/admin/voice/setup`). That press makes the guest account with Calendar and Grocery access, mints her token with exactly `PAT_HOUSE_SCOPES` plus an optional Zone Mode token for the Keeper, saves `BURROW_PAT_USERNAME`/`BURROW_PAT_TOKEN_ID`, and returns the example Home Assistant package filled in with the house's address and speakers.
- **Other connections (Setup, M5)**: `server/admin-connect.ts` tests Music Assistant, the photo server and each AI key with what is typed or saved, writing nothing. It also connects Google Calendar from a phone: `connect/calendar/start` gives the consent address for a Desktop-app client, the Keeper pastes back the `http://127.0.0.1:8788/?code=…` address Google redirects to, and `connect/calendar/finish` exchanges it with the kept PKCE verifier. It reuses `tools/calendar-auth.ts`'s checks, including the wall account's role on the family calendar, and saves the refresh token as a sealed setting. Saving the photo server's settings restarts the Pensieve lane in place (`runningLanes()` in `server/modules/index.ts`).
- **Features on and off (Setup, M6)**: `BURROW_FEATURES_OFF` (a comma list of module ids, written by the desk's Features group) is read at request time through `server/features.ts` (`featureOn`, `liveOnly`). A module that is off keeps its migrations, rows, export, restore and media gates, but gets no menu entry, home widget or `/api/panel` block, and its `/api/m/<id>/*` and `/api/panel/m/<id>/*` routes answer 404 as if never installed. `/api/session` sends `off_hrefs` (the client sends an old bookmark home and the desk hides that module's area) and `/api/panel` sends `off` (the wall leaves out that module's places, `WALL_PLACE_FEATURE` in `client/src/wall/home/places.ts`). The calendar and photo lanes skip their ticks while off; integrity work (`scriptorium.start`, the Zone Mode clock) always runs. A new module needs nothing extra to be switchable; walk `liveOnly(MODULES)`, not `MODULES`, for any new surface the family sees, and keep `MODULES` for export, restore, scopes and media gates. How the wall's cards and doors give way is a proposal awaiting approval (`docs/mockups/wall-features-off.html`).
- **The house's rooms and Home Assistant's areas (Setup, M7a)**: `server/modules/map/house-rooms.ts`. A Keeper renames a room of the drawn plan (`map_room_names`, `PATCH /api/m/map/rooms/:id`; blank gives the plan's name back) and every Map surface follows: serve rooms through `namedFloors(db)` / `namedSpellZones(db)`, never the bare `ROOMS` labels. Home Assistant's areas are read with one `POST /api/template` (`AREAS_TEMPLATE`; the demo house's fixture areas when nothing is connected); `map_area_rooms` keeps which room each area is (room `NULL`: not on the Map), and `POST /api/m/map/areas/place` places only marks still in the drawer that no person placed (`room IS NULL AND placed_by IS NULL`), skipping a mark whose areas disagree. Both tables travel in `map/rooms.json`, written once either has a row. The desk's cards are `client/src/screens/MapRooms.tsx`, under the Map area. Drawing a different floorplan is not covered here.
- **Backup & move (Setup, M8)**: `server/admin-backup.ts`. `GET /api/admin/config-bundle` is one JSON file: the desk's plain settings, the roster in `family.local.json`'s members shape (no password, PIN or hash), the Map's room names and area rooms, and the *names* of secrets left out. `POST …/config-bundle/preview` compares it line by line and writes nothing; `…/apply` loads settings and Map words all or nothing (one invalid line refuses the load) and never creates people. `GET /api/admin/export` is `collectExport` as a `.tar.gz` (`server/lib/tar.ts`, ustar). `DELETE /api/admin/initial-credentials` removes the seed's first-passwords file; `settingsView` says whether it is there. `server/snapshot.ts` copies `settings.key` beside the snapshots (mode 600) and never overwrites a different key there. A new desk answer that is not JSON returns a `Response` from `handleAdmin`; `app.ts` passes it through.
- **House themes (Setup → Theme)**: `shared/house-themes.ts` lists Everyday and five themes; `BURROW_THEME` (group `look`, kind `theme`, live) is read by `server/house-theme.ts`, and `houseSeason` wears it when no module answers a season (a season still wins). Each theme is a whole `[data-theme="<id>"], [data-theme-preview="<id>"]` block in `design/tokens.css`: every Everyday token plus its type (`--display`, `--body`, `--wall-serif`, `--wall-display`), box shapes (`--radius*`, `--card-edge`, `--card-frame`, `--card-frame-style`, `--wall-card-*`, `--wall-door-radius`), wall title and light, kit, Pat's door, the Map's and the newspaper's inks. `client/src/themes.css` holds what a token cannot: the self-hosted `@fontsource` fonts (Latin only, pinned) and each theme's pattern, picture and wall ground from `client/public/themes/<id>/`. Icons: `client/src/theme-icons.tsx` redraws `home`, `broom`, `letter`, `orb`, `basin`, `map` per theme and `Icon` follows `useHouseTheme()` (`client/src/theme.ts`, repainted by `paintTheme`). The wall kit is repainted per theme at build time (`shared/theme-kit.ts`, the plugin in `vite.config.ts`, served from `/themes/<id>/kit/`); demo faces and photos have a copy per theme in `client/public/demo/<id>/`. Backyard is the one light-ground theme: its `--on-*` inks are dark, so never paint a ground ink on a dark fill, and put text on an `--accent` fill in `--surface`. A new surface needs nothing extra if it uses tokens; check it in Backyard and Galaxy (`test/house-themes.test.tsx`; the contrast sweeps read every block). The Keeper can give any theme the house's own picture (`BURROW_THEME_PICTURES`, `theme=<sha256>` pairs; `POST|DELETE /api/admin/theme-picture/:theme`, magic-byte checked through `storeMedia`); it is family media, kept alive and exported by `referencedMedia` reading that setting, sent as `theme_picture` in `/api/session` and drawn by `paintOwnPicture` (`client/src/theme.ts`). Pat's orb takes each theme's colours and mark (`client/src/wall/pat/PatGlyph.tsx`, `--pat-orb-*`, `--pat-glyph-*`), and the Map's walking trail each theme's step (`client/src/wall/map/steps.tsx`: footprints, snowflakes, paw prints, stars, bananas) in the footprint's 9×15 box, so placement and animation never change.
- **Update from GitHub (`tools/nas-update.sh`)**: downloads `main`, a branch or `pr/N` as GitHub's tarball, keeps the old folder as `<app>.previous`, copies the new files in (never `.env`, `var/` or `update.log`), writes `.deployed` (repo, ref, commit, time), runs `docker compose up -d --build` and waits for `/healthz`; a failed build puts the old files back. It is one `{ … }` block so bash reads it whole before replacing its own folder. The desk's Setup header shows `.deployed` through `readDeployed()` (`server/admin-settings.ts`). `.deployed` is gitignored but must stay out of `.dockerignore`. Tests: `test/nas-update.test.ts` (a stand-in docker, no network).
- **Export**: plain settings travel in the export as `settings.json` (written only when the desk holds a value) and are restored by `server/restore-drill.ts`; `settings_secrets` is listed in `NOT_IN_THE_EXPORT`.

---

## 2. The module contract

A module in The Burrow is **one `BurrowModule` object** registered in `MODULES` inside `server/modules/index.ts`. That single registry entry automatically wires six surfaces:

1. **Schema migrations** (`migrations`)
2. **Authenticated portal API routes** (`/api/m/<id>/*`) and **Wall panel API routes** (`/api/panel/m/<id>/*`)
3. **Navigation entry** (`nav`)
4. **Home screen widget** (`widget`)
5. **1920×1080 Wall panel block** (`panel`)
6. **Durable Markdown/JSON export and restore** (`exportContent` and `restore`)

Deleting a module's entry from `MODULES` removes all six surfaces cleanly.

### Files a New Module Must Touch

When adding or removing a module, update this exact checklist:

| File | What to Update |
|---|---|
| `server/modules/<id>/index.ts` | Export the `BurrowModule` implementation (`id`, `title`, `nav`, `migrations`, `routes`, `panelApi`, `widget`, `panel`, `exportContent`, `restore`). |
| `server/modules/index.ts` | Import the module and add it to the `MODULES` array. |
| `server/auth.ts` | Add `'<id>:keeper'` to `KEEPER_SCOPES` (hand-written by design so registering a module never silently opens an admin-by-proxy lane). If the module is family-only or parents-only, add `'<id>'` to `FAMILY_ONLY_MODULES` or `PARENTS_ONLY_MODULES`. |
| `server/admin.ts` | Add a human-readable label for `'<id>:keeper'` in `scopeOptions`. |
| `client/src/nav.ts` | Add the module's `href` (`/<id>`) to its group in `NAV_GROUPS` and map its icon in `NAV_ICON`. |
| `client/src/api.ts`, `client/src/App.tsx`, `client/src/screens/Home.tsx`, `client/src/screens/Panel.tsx` | Add TypeScript response types, the route screen in `client/src/App.tsx`, the home widget card in `client/src/screens/Home.tsx`, and (if shown on the kitchen wall) the wall place in `client/src/screens/Panel.tsx` / `client/src/wall/contract.ts` (`WALL_BLOCK_PLACES`). |
| `server/restore-drill.ts` | If your module creates any intentionally transient or cache tables, list each one in `NOT_IN_THE_EXPORT` with a clear explanation. Every durable table **must** be exported in `module.exportContent()` and restored in `module.restore()`. |

### Server Handler Invariants

- **Audit Every Mutation**: every non-GET route handler that mutates state must call `audit(db, ...)` inside the handler body (`test/burrow.test.ts` sweeps handler sources to enforce this).
- **One Request Body Guard**: always read JSON, multipart, or binary request bodies through `ctx.body` / `readRequestBody` (`server/lib/request-body.ts`), never raw `req.json()`. It validates malformed Unicode before any SQLite write.
- **Magic-Byte Media Validation**: never trust a filename extension for uploaded files; verify media types via magic bytes.

---

## 3. The 1920×1080 No-Scroll Wall Geometry Contract

The kitchen wall (`/panel`) is a fixed **1920×1080** stage (`WALL_W = 1920`, `WALL_H = 1080` in `client/src/wall/contract.ts`). Whether displayed on a 27-inch wall monitor, a TV, or an iPad/tablet scaled to fit, its internal coordinate system is locked:

- **Zero Scrollbars Ever**: at `1920×1080`, `document.documentElement.scrollWidth` must equal `1920` and `scrollHeight` must equal `1080`. Content inside cards must budget its row counts (like `TODAY_BUDGET` in `client/src/wall/home/places.ts`) rather than overflowing the stage.
- **Fixed Card & Place Boxes (`client/src/wall/home/places.ts`)**: `WALL_CARDS` (`header`, `today`, `music`, `tasks`, `photo`, `verse`, `dock`) and `WALL_PLACES` (`weather`, `timer`, `note`, `dinner`, `countdown`, `koin`, `people`) define exact pixel bounding boxes so features never collide.
- **Arm's-Length Touch Ergonomics**:
  - Interactive touch targets on the wall must be at least **`64×64px`**.
  - Readable body text on wall cards must be at least **`20px`**.
- **LAN-Only Wall Security**:
  - Every `/api/panel` and `/api/panel/*` route returns **HTTP `404`** if the request carries untrusted reverse-proxy headers (`cf-connecting-ip`, `x-forwarded-for`, `x-real-ip`, `forwarded`, `true-client-ip`) unless `BURROW_TRUST_PROXY=1`.
  - Wall writes (such as Note pad saves, Timer starts, Burrow Koin reward requests, or wall calendar event adds) and full photo album reads require the client IP to match `BURROW_WALL_NETS` (which defaults to `127.0.0.1,::1` when unset).

---

## 4. The Mockup-First Workflow

Whenever a human asks for a new screen, a new wall card, or a visual layout redesign:

1. **Build a Standalone HTML Mockup First**: before editing React components in `client/src/`, create a self-contained HTML mockup file (for example in `var/mockup-draft.html`) that inline-imports or copies the CSS tokens from `design/tokens.css`.
2. **Include Realistic States**: render the screen at its real target dimensions (`1920×1080` for the kitchen wall, `390×844` for mobile phones, `1280×800` for desktop portal) including fullest-data and empty-data states.
3. **Get Human Approval Before Wiring React**: once the human confirms the layout, typography, and contrast in the HTML mockup, port the markup and styles into `client/src/` and verify with `bun run verify-custom`.

---

## 5. CSS & React Traps That Have Actually Bitten

Read these carefully before writing a single line of CSS or React in `client/src/`:

1. **Two Ink Scales (`--ink*` vs `--on-*`)**:
   - `--ink`, `--ink-2`, and `--ink-muted` are dark ink tokens for text painted **on a cream/parchment card** (`background: var(--paper)` or `var(--card)`).
   - `--on-ground` and `--on-ground-muted` are light cream/gold tokens for text painted **directly on the dark crimson/jewel ground**.
   - Which scale applies depends on **whether the element paints its own card background**, never where it sits in the component hierarchy. Mixing them up produces unreadable `1.2:1` contrast.
2. **Never Transition a `var()` Background Colour Across `[data-theme]`**:
   - Do **not** write `transition: background ...` or `transition: background-color ...` anywhere in client CSS. When `[data-theme]` or `[aria-pressed]` swaps a CSS custom property (`var(--paper)`), browsers can pin the computed value at the old colour permanently.
   - `grep -nE 'transition:[^;]*background'` over `client/src/` must return **0 matches** (enforced by `bun run verify-custom`).
3. **No Raw Hex Colours in Component CSS**:
   - Every colour in `client/src/**/*.css` must use a semantic token from `design/tokens.css` (`var(--ink)`, `var(--paper)`, `var(--gold)`, `var(--crimson)`, etc.).
4. **Never Read a React Event (or Mutable Ref) Inside a `setState` Updater**:
   - React nulls `event.currentTarget` as soon as the event handler returns, while `setState(prev => ...)` updater functions run asynchronously during flush.
   - **Always capture event fields (`clientX`, `clientY`, `value`, `getBoundingClientRect()`) into local `const` variables at the top of the event handler**, and use only `prev` and those local constants inside the state updater.
5. **Interactive Touch Surfaces Must Be HTML Elements, Never `<svg>` Roots**:
   - WebKit on iPads and touch monitors does not reliably honor `touch-action` or pointer events on `<svg>` roots. Keep `<svg>` elements purely presentational (`pointer-events: none`) inside interactive HTML `<button>` or `<div>` hit targets.
6. **Use `overflow-x: clip` (Not `hidden`) and `100dvh` (Not `100%`)**:
   - `overflow-x: hidden` turns an ancestor into a scroll container and silently breaks `position: sticky` headers. Use `overflow-x: clip`.
   - `min-height: 100%` cannot resolve against a `min-height` parent; use `100dvh`.

---

## 6. Verification Gates

Never claim a customization or feature is complete without running these verification commands and reading their output:

```bash
# 1. Validate family.json / family.local.json, Map ROOMS/MAP_PLAN/SVG parity, CSS token rules, AGENTS.md, and TypeScript types:
bun run verify-custom

# 2. Run the TypeScript compiler check directly (must exit 0 with zero output):
bunx tsc --noEmit

# 3. Build the production Vite client bundle:
bun run build

# 4. Run the automated test suite (size to the test file you touched while iterating, then full suite):
bun test

# 5. Verify durable export and restore-drill parity across all SQLite tables:
bun run seed && bun run export && bun run restore-drill && bun run roundtrip
```
