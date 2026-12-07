# The Burrow · Open-Source Family Command Center

**Own your family calendar, chore board, reward currency, moving-photo newspaper, and home dashboard—without a locked-down screen, a monthly subscription, or a cloud account.**

Built for **Video 577 ("We Beat Skylight Calendar")**, **The Burrow** is a local-first family portal (`/`) and 1920×1080 kitchen wall dashboard (`/panel`) powered by **Bun + TypeScript + React + SQLite**.

- **Run it anywhere**: starts in 30 seconds with `bun start` or `docker compose up -d` on any laptop, Mac Mini, Windows/Linux PC, Synology/Unraid NAS, Proxmox VM, or Raspberry Pi.
- **Put it on any screen**: open `/panel` on an old iPad on the kitchen counter, an Android tablet, any web browser, a TV, or a 27-inch touchscreen monitor on the wall. Open `/` on parents' phones and laptops.
- **Set it up from a phone**: sign in as `admin`, and the **Keeper's Desk** walks you through the rest: the family, the house's name, a theme, Home Assistant, photos, music, Google Calendar and backups. No files to edit, no terminal.
- **Use whatever tools you want**: works **100% standalone out of the box** with zero `.env` keys required (using built-in demo providers and local SQLite; demo mode is on by default when integrations are unconfigured, and setting `BURROW_DEMO_MODE=off` disables all sample demo data immediately). If you happen to run Google Calendar, Home Assistant, Immich, or Music Assistant, each one connects independently—or you can paste a prompt from [`PROMPTS.md`](PROMPTS.md) into Claude Code, Codex, or Cursor to swap in whatever tools you actually own.

> This is **drivingtheproject/the-burrow-custom**, a fork of [theNetworkChuck/the-burrow](https://github.com/theNetworkChuck/the-burrow). On top of the original it adds the Keeper's Desk **Setup** (simple first-run setup, people, connections, features on and off, the Map's rooms, backup & move), **house themes**, and a **one-press updater** for Synology. See [What this fork adds](#what-this-fork-adds).

![The Burrow 1920x1080 Kitchen Wall Home Board](docs/screenshots/wall-home.png)

---

## Contents

- [Quickstart](#quickstart-30-seconds--zero-api-keys-required): Bun, Docker, Synology NAS
- [First steps](#first-steps-the-admin-account)
- [What ships: the 8 modules](#what-ships-in-the-starter-the-8-core-modules)
- [Make it yours from the Keeper's Desk](#make-it-yours-from-the-keepers-desk-no-files-no-shell)
- [House themes](#house-themes)
- [**Updating The Burrow**](#updating-the-burrow)
- [What this fork adds](#what-this-fork-adds)
- [Make it yours with AI](#make-it-yours-with-ai-promptsmd--agentsmd)
- [Privacy, network traffic & LAN security](#privacy-network-traffic--lan-security)
- [Useful commands](#useful-commands)

---

## Quickstart (30 Seconds · Zero API Keys Required)

### Option A: Run with Bun (Windows, Mac, Linux, Pi)

Install [Bun](https://bun.sh) and [Git](https://git-scm.com) first:

```bash
# Windows (PowerShell)
powershell -c "irm bun.sh/install.ps1 | iex"

# macOS, Linux, Raspberry Pi
curl -fsSL https://bun.sh/install | bash
```

Then, in PowerShell or a terminal:

```bash
git clone https://github.com/drivingtheproject/the-burrow-custom.git
cd the-burrow-custom

bun install
bun run seed     # Creates var/burrow.sqlite with the admin account (admin / admin123); add --demo for the demo family
bun run build    # Builds the Vite React client into client/dist
bun start        # Listening on http://localhost:7780
```

To let a tablet on your home network use the wall's buttons (notes, timers, Koin requests), allow your network at **Keeper → Setup → Network & server**, or put `BURROW_WALL_NETS=private` in `.env`. With Bun the default allows only the computer itself.

### Option B: Run with Docker Compose (Any Docker Host or NAS)

```bash
git clone https://github.com/drivingtheproject/the-burrow-custom.git
cd the-burrow-custom

cp .env.example .env   # all comments: the house still starts in demo mode
docker compose up -d
```

The container seeds `/app/var/burrow.sqlite` on first boot and keeps it in the `burrow-data` Docker volume, so rebuilding or updating never touches your data (to keep it in a host folder instead, run `mkdir -p var` and switch to the `./var:/app/var` bind mount in `docker-compose.yml`). The Compose file allows wall writes from private home networks and sets the timezone to `Europe/Berlin`; change `BURROW_TZ` in `.env` or at the Keeper's Desk.

### Option C: Synology NAS (Container Manager, DSM 7.2+)

**With the updater (no SSH, nothing to copy by hand):** create the Task Scheduler task described in [Update on a Synology NAS](#synology-nas-update-from-github-with-task-scheduler-no-ssh), but for the very first run use this command. It downloads The Burrow into `/volume1/docker/the-burrow` (an empty or missing folder is fine), makes `.env`, builds the container and starts it:

```bash
curl -fsSL https://raw.githubusercontent.com/drivingtheproject/the-burrow-custom/main/tools/nas-update.sh -o /tmp/burrow-update.sh && BURROW_APP_DIR=/volume1/docker/the-burrow bash /tmp/burrow-update.sh main
```

Container Manager then shows the running containers. After that first run, change the task's command to the normal one (`bash /volume1/docker/the-burrow/tools/nas-update.sh main`).

**By hand:** download the repository (**Code → Download ZIP** on GitHub), copy the folder to the `docker` shared folder (for example `\\<nas>\docker\the-burrow` from Windows), copy `.env.example` to `.env` inside it, then in Container Manager choose **Project → Create**, path `/docker/the-burrow`, **Use existing docker-compose.yml**.

Either way, open `http://<nas-ip>:7780` and sign in as `admin` / `admin123`.

### Open Your Screens

- **Kitchen Wall Dashboard (1920×1080, login-free on LAN)**: [`http://localhost:7780/panel`](http://localhost:7780/panel)
- **Family Portal (Phone & Desktop)**: [`http://localhost:7780/`](http://localhost:7780/). Sign in as **`admin`** with the password **`admin123`**.
- **Want the demo family to look around first?** Seed with `bun run seed --demo` instead: its sign-ins are written to `var/initial-credentials.txt` (in Docker: `docker compose exec burrow cat /app/var/initial-credentials.txt`), and the kids' wall PINs are `1111`, `2222`, `3333`, `4444`. A roster in `data/family.local.json` is still seeded as before.

---

## First Steps (the admin account)

Every house has one setup account, **`admin`**. It can do everything at the Keeper's Desk, but it is **not one of the family**: it never appears on the wall, in task lists, in the calendar's faces or anywhere else the family sees, and it cannot be archived, deleted or demoted.

1. Sign in as `admin` / `admin123`. You land on **Keeper → Setup**, which shows **First steps** until they are done.
2. **Change the admin password.**
3. **Add the family**: each parent and child in one go (password, wall PIN, Burrow Koin earning, memory decks, home speaker).
4. **Name the house**, pick the timezone, and choose a [theme](#house-themes).
5. Open `/panel` on the kitchen screen. Parents sign in on their phones with their own accounts.
6. Once everyone has their own password, delete `initial-credentials.txt` at **Setup → Backup & move**.

Prefer the shell or an AI agent? Write `data/family.local.json` (gitignored, so real names and birthdays never reach GitHub) and run `bun run reset-family --yes`; [`PROMPTS.md`](PROMPTS.md) Prompt 1 does this with an interview.

---

## What Ships in the Starter (The 8 Core Modules)

| Module | Wall Surface (`/panel`) | Family Portal (`/`) | Standalone vs. Connected |
|---|---|---|---|
| **Calendar** (`calendar`) | **Today Card** with face rings + **THE DAY** (Week & Month views, PIN/voice event add, automatic 60-day birthday & holiday countdowns) | `/calendar` schedule & countdown manager | Boots with relative-to-today demo events and supports standalone local SQLite event creation; optionally mirrors Google Calendar (`BURROW_CAL_*`), connected from a phone at the Keeper's Desk. |
| **Tasks & Burrow Koin** (`tasks`) | **Tasks Card** with live progress rings, **Burrow Koin** balances, Zone Mode chore timer takeover, and PIN-gated reward shop (`FAMILY`) | `/tasks` parent task editor, coin pay table, & reward approvals | 100% local SQLite with append-only coin ledger (`tasks_koin`); optional Home Assistant `script.zone_mode` cues. |
| **Groceries & Dinner** (`grocery`) | **Tonight's Dinner** banner at the foot of Today + voice update door | `/grocery` shared shopping list & weekly dinner planner | 100% local SQLite (`grocery/dinner.md` export). |
| **Pensieve & The Daily Burrow** (`pensieve`) | **On This Day** tilted photo card, full-screen **Memories** album viewer, and **The Daily Burrow** moving-photo newspaper screen saver | `/pensieve` photo memories & face chooser | Boots with synthetic photos and looping H.264 MP4 motion clips; optionally connects to Immich (`BURROW_IMMICH_*`). |
| **The Owlery** (`owlery`) | Pinned yellow **Note Slip** beside today's photo + full-screen **finger-drawing Note Board** | `/owlery` ink pad & family owl mail | 100% local SQLite (`owlery_note_sheets` & `owlery_letters`). |
| **The Marauder's Map** (`map`) | **THE HOUSE** interactive 2-floor etched-ink floorplan with tap-to-toggle room candles, house spells, a walking trail in the theme's own steps, header **Weather**, and **Timers** | `/map` room & device controls | Ships with a 19-room, 2-floor sample house and demo weather; optionally connects to Home Assistant (`BURROW_HASS_*`). Rooms can be renamed and Home Assistant areas placed at the Keeper's Desk. |
| **Music** (`music`) | **Music Card** on the home board with play/pause and room speaker picker | `/music` household favorites (`music_hearts`) & home speakers (`music_home_speakers`) | Boots with demo speaker queues; optionally connects to Music Assistant (`BURROW_MUSIC_ASSISTANT_*`, `BURROW_MUSIC_SPEAKERS`), with live speaker playback routed through Home Assistant speaker entities (`BURROW_HASS_URL` + `BURROW_HASS_TOKEN`). |
| **The Remembrall** (`scriptorium`) | **Verse / Memory Card** at bottom-right of the home board | `/remembrall` shared decks with per-person FSRS-6.0 spaced repetition | 100% local SQLite seeded from `data/family-verses.md` and `data/family-catechism.md`. |

Any module your family doesn't use can be switched off at **Setup → Features**.

### The Daily Burrow (Moving-Photo Front Page)

When the kitchen wall sits idle, it transforms into **The Daily Burrow**—a MinaLima-inspired broadsheet newspaper featuring "On This Day" family headlines and continuously looping H.264 motion clips. Touch anywhere on the glass to return instantly to the home board.

![The Daily Burrow Moving-Photo Newspaper](docs/screenshots/daily-burrow.png)

### The Two-Floor Sample Marauder's Map (`THE HOUSE`)

Tap **THE HOUSE** in the bottom dock to open the interactive two-floor architectural map (`Living Room`, `Kitchen`, `Dining Room`, `Entry`, `Study`, `Upstairs Hall`, `Primary Bedroom`, `Kids Room 1`, `Kids Room 2`, `Bath`). In demo mode, tapping any candle, spell, or TV remote button updates the in-memory house state immediately.

![The Two-Floor Marauder's Map](docs/screenshots/wall-map.png)

---

## Make It Yours from the Keeper's Desk (No Files, No Shell)

Sign in as `admin` (or a parent) and open **Keeper → Setup**. Everything below can be done from a phone, and nothing in it needs an AI agent or a terminal. Each page says what it changes, and every connection can be tested before you save it.

| Setup page | What you can do there |
|---|---|
| **First steps** | Shown on a new house until the admin password is changed and a family member exists. |
| **House & branding** | The house name, the Daily's title, the coin's name, the timezone, and the demo stand-ins on or off. |
| **Theme** | One of five built-in looks or *Everyday*, and your own picture for any theme. See [House themes](#house-themes). |
| **Features** | Turn off any module your family doesn't use (Music, Pensieve, the Remembrall, …). It leaves the menu, the home screen and the kitchen wall; its data is kept and still exported. |
| **People** | Add a person in one go (password, wall PIN, Koin earning, decks, home speaker), archive or delete someone, or *start fresh* with your own family. |
| **Home Assistant** | Test the address and token before saving, then pick the weather, speakers and scripts from what your house actually has. |
| **Voice (Pat)** | Set up Pat, the voice assistant, with one press: it makes Pat's account and token and writes the Home Assistant package for you, filled in with your house's address and speakers. |
| **Music Assistant · Photos (Immich) · AI helpers** | Test each connection with what you typed before saving it. |
| **Google Calendar** | Connect from a phone: open Google's consent page, then paste back the one address Google sends you to. |
| **Network & server** | Which networks may use the wall's buttons (`BURROW_WALL_NETS`). Start-up settings (host, port, database path) are shown read-only. |
| **Backup & move** | Download the whole export as one file; download a *settings bundle* (settings, roster and Map names, never a secret) and load it into another Burrow after seeing every change it makes; delete `initial-credentials.txt`. |

The Setup header also shows which version is running, for example *Running pull request #12 · c1f4d4a · updated 7 Dec, 14:15* (written by the [updater](#updating-the-burrow)).

Elsewhere at the Keeper's Desk:

- **The Map**: rename the plan's rooms (*Kids Room 1 → Aarav's Room*), and say which room each Home Assistant area is, so its devices are placed in one press.
- **People & secrets** (passwords, PINs, guests), **The Remembrall**, **Music** (home speakers) and **Tasks**.
- **Family activity**, **Sessions & the log** (signed-in devices and who changed what) and **Agent keys** for AI agents and scripts (see [`docs/AGENT-API.md`](docs/AGENT-API.md)).
- **The kitchen wall** button at the top: the wall's own settings.

A value saved at the desk wins over `.env`; press *reset* and `.env` applies again. Secrets (tokens, keys) are encrypted in the database with `var/settings.key` and are never shown again, exported or logged. Keep that file with your backups: `bun run snapshot` copies it beside each snapshot.

---

## House Themes

**Keeper → Setup → Theme** dresses the whole house, the portal and the kitchen wall alike:

| Theme | The look |
|---|---|
| **Everyday** | Teal, cream and gold: the house as it ships |
| **Great Hall** | Scarlet and gold, candlelight and parchment |
| **Winter Wood** | A snowy wood at night under a lamppost |
| **Backyard** | Pastel sky, sunny grass and warm orange: playtime in the garden (the one light theme) |
| **Galaxy** | Deep space, starlight and bright signal yellow |
| **Banana Lab** | Banana yellow, denim blue and busy little gadgets |

![The kitchen wall in each of the six themes](docs/screenshots/wall-themes.jpg)

Each theme brings its own:

- **Colours and fonts**, including the text colours, so everything stays readable on that theme.
- **Boxes**: card colours, corner radius, borders and shadows, on the portal and on the wall.
- **Icons and pictures**: the menu's main icons, the wall's door icons, the home screen's picture, a background pattern, and a full kitchen-wall background for Backyard.
- **The wall's pictures**: the task marks, the coin and the demo photos and faces are repainted to match.
- **Pat's orb**: an owl, a lantern, the sun, a satellite dish or a light bulb.
- **The Map's walking trail**: footprints, snowflakes, paw prints, stars or bananas.

**Your own picture:** under *Your own picture* on the same page, give any theme a photo or drawing of your own; it replaces that theme's picture on the home screen. Pictures are checked by their content (not their file name), kept with the family's media and included in the export. *Put the theme's back* removes it.

Every screen and the wall change on their next refresh. Fonts and pictures ship with the app, so nothing is fetched from the internet. The themes are original artwork inspired by moods and colours; they contain no characters, logos or official lettering.

---

## Updating The Burrow

Updates replace the app's files and rebuild it. **Your data, `.env` and `settings.key` are never replaced**, and any database changes a new version needs are applied by itself when it starts. Pick the section for how you installed it.

**Before an update, especially when trying a branch,** download a backup at **Keeper → Setup → Backup & move → Download the export**, or take a verified database snapshot:

```bash
bun run snapshot                                                         # Bun: to ~/Backups/burrow (or BURROW_BACKUP)
docker compose exec -e BURROW_BACKUP=/app/var/backups burrow bun run snapshot   # Docker: into the data volume
```

### Synology NAS: update from GitHub with Task Scheduler (no SSH)

`tools/nas-update.sh` downloads a version straight from GitHub, swaps the files in the app folder, rebuilds the container and checks that it answers. If the build fails, it puts the old files back and the running house keeps running. You can use it to try a branch or a pull request before it is merged.

**Create the task once:**

1. In DSM, open **Control Panel → Task Scheduler → Create → Scheduled Task → User-defined script**.
2. **General:** name it `Update The Burrow`, user **`root`**, and untick **Enabled** so it runs only when you press **Run**.
3. **Task Settings → Run command:**
   ```bash
   bash /volume1/docker/the-burrow/tools/nas-update.sh main
   ```
   If the app folder doesn't have the script yet (or doesn't exist), use the first-time command from [Option C](#option-c-synology-nas-container-manager-dsm-72) for one run, then change it back to this one.

**Each time you want to update:**

1. Select the task and press **Run**. It takes a few minutes (the first build longer).
2. Read `update.log` in the app folder with File Station. The last line says *Done: The Burrow is running branch main at commit …*, or why it stopped.
3. Open the Keeper's Desk: the Setup header shows the version now running.

**Try a branch or a pull request:** edit the task and put a branch name (`feature/house-admin`) or a pull request (`pr/14`) in place of `main`, then **Run**. Edit it back to `main` and **Run** again when you are done.

**Good to know:**

- The updater keeps `.env`, the `burrow-data` volume (or a `var/` folder) and `update.log`. The files it replaced stay in `the-burrow.previous` beside the app folder until the next update.
- **Going back:** run the task again with the version you had before (usually `main`). A version's database changes are almost always additions, so an older version normally runs on the newer database. If it doesn't, put back the snapshot you took first: stop the project, copy the snapshot over `burrow.sqlite` in the data volume (and delete `burrow.sqlite-wal` and `burrow.sqlite-shm` beside it), and start the project.
- **A snapshot from Task Scheduler:** make a second task (user `root`, not enabled) with the command `/usr/local/bin/docker exec -e BURROW_BACKUP=/app/var/backups the-burrow bun run snapshot` and **Run** it before an update. The verified copy lands in `backups/` inside the data volume.
- Optional settings, written before `bash` in the command (for example `BURROW_PORT=8080 bash …`):
  - `BURROW_REPO`: another fork (default `drivingtheproject/the-burrow-custom`).
  - `BURROW_PROJECT`: if you named the Container Manager project something other than the folder.
  - `BURROW_PORT`: if you changed `7780`.
  - `GITHUB_TOKEN`: only for a private repository.
- It works on any Linux Docker host too: `bash tools/nas-update.sh main` from the app folder.

**By hand instead:** download the new version (**Code → Download ZIP**), copy its files over the app folder (keep your `.env`), then in Container Manager select the project and choose **Action → Build**. The data stays in the `burrow-data` volume.

### Docker Compose (any host)

```bash
cd the-burrow-custom
git pull
docker compose up -d --build
docker image prune -f     # optional: remove the old image
```

To try a pull request: `git fetch origin pull/14/head:pr-14 && git switch pr-14`, then `docker compose up -d --build`. Go back with `git switch main && docker compose up -d --build`.

### Bun (Windows, Mac, Linux, Pi)

Stop the server (Ctrl+C in its window), then:

```bash
cd the-burrow-custom
git pull
bun install
bun run build
bun start
```

Try a branch with `git switch feature/x` (or a pull request with `git fetch origin pull/14/head:pr-14 && git switch pr-14`), run the same `bun install`, `bun run build`, `bun start`, and go back with `git switch main`. If you run it as a service (systemd, Windows Task Scheduler, pm2), restart the service instead of `bun start`.

### Bring in updates from the original project

This fork follows [theNetworkChuck/the-burrow](https://github.com/theNetworkChuck/the-burrow). To pull its new work into the fork, press **Sync fork** on the fork's GitHub page, or:

```bash
git remote add upstream https://github.com/theNetworkChuck/the-burrow.git   # once
git fetch upstream
git switch main
git merge upstream/main     # resolve any conflicts, then run the checks below
git push
```

The fork has changed many of the same files, so expect conflicts. Run `bun run verify-custom`, `bunx tsc --noEmit`, `bun run build` and `bun test` before pushing, then update the NAS as above.

---

## What This Fork Adds

| Change | What it does |
|---|---|
| **Settings engine** | Every setting the desk can change is declared once (`server/settings/registry.ts`). Desk values win over `.env`; secrets are encrypted with `settings.key`. |
| **Keeper's Desk → Setup** | House & branding, people, Home Assistant and Pat in one press, every other connection tested before saving, Google Calendar from a phone. |
| **Simple setup** | One `admin` account (`admin` / `admin123`) that sets up the house and is never shown to the family; *First steps* on a new house. |
| **Features on and off** | Hide modules the family doesn't use without losing their data. |
| **The Map's rooms** | Rename rooms; match Home Assistant areas to rooms and place their devices in one press. |
| **Backup & move** | Export download, settings bundle with preview, start fresh. |
| **House themes** | Five built-in looks plus *Everyday*, your own picture, Pat's mark and the Map's steps per theme. |
| **Synology-ready Docker** | A Compose file Container Manager can read, `Europe/Berlin` by default, wall writes allowed from home networks. |
| **Updater** | `tools/nas-update.sh`: install `main`, a branch or a pull request from Task Scheduler, with automatic roll-back of a failed build and the running version shown on the desk. |

**In the works** (mockups awaiting approval in [`docs/mockups/`](docs/mockups/)):

- **Draw your own floor plan** (`floorplan-editor.html`): draw floors, rooms, doors, windows and furniture with a mouse, trace over a photo of your plan, and place Home Assistant devices; your drawing would replace the sample house everywhere.
- **The wall when features are off** (`wall-features-off.html`): how the wall's cards and doors give way when a module is switched off.

---

## Make It Yours with AI (`PROMPTS.md` & `AGENTS.md`)

The real point of Video 577 isn't that you should copy our exact house—it's that **software is now personal**. You can open an AI coding agent in this folder and reshape the entire app around your family in minutes:

1. **[`PROMPTS.md` — 6 Copy-Paste AI Customization Prompts](PROMPTS.md)**
   - **Prompt 1 (`Interview Me & Customize Our Family Portal`)**: Your AI interviews you about your family members, kids' ages, chore rewards, and screens, writes your personal roster to gitignored `data/family.local.json` (so public GitHub forks never commit real children's names, birthdays, or PINs!), and runs `bun run reset-family --yes` (or in Docker: `docker compose cp data/family.local.json burrow:/app/var/family.local.json && docker compose exec burrow bun run reset-family --yes`, or via `BURROW_FAMILY_CONFIG`).
   - **Prompt 2 (`Swap or Remove External Integrations`)**: Replace Immich with a local photo folder, replace Google Calendar with an `.ics` URL, or remove smart-home/music cards for a simpler board.
   - **Prompt 3 (`Draw Our House Map from a Floorplan Image`)**: Hand your AI a photo or sketch of your floorplan to generate custom etched-ink room SVGs in `client/public/map/plan/rooms/`.
   - **Prompt 4 (`Build a Brand-New Module`)**: Add a new module through the one-line `server/modules/index.ts` contract.
   - **Prompt 5 (`Mockup a New Screen First`)**: Generate a standalone HTML mockup before editing React components.
   - **Prompt 6 (`Optional Voice Assistant & Home Assistant Wiring`)**: Customize the Home Assistant YAML and voice webhooks for your entities.
2. **[`AGENTS.md` / `CLAUDE.md` — The AI Agent Operating Manual](AGENTS.md)**
   - Auto-loaded by Claude Code, Codex, Cursor, and Antigravity. Teaches your AI the `"shared content, per-person state"` SQLite pattern, the 1-line module contract, the settings registry, house themes, the 1920×1080 no-scroll wall geometry rules, and the CSS/React guardrails.
3. **`bun run verify-custom` (`tools/verify-custom.ts`)**
   - Automated validator that every prompt runs to verify `data/family.json` (and `data/family.local.json`), Map room/SVG parity, CSS token rules, `AGENTS.md` references, and TypeScript compilation.

---

## Optional: How NetworkChuck Built the Physical Wall in Video 577

Want to build the exact 27-inch kitchen touchscreen and "Hey Pat" local voice satellite from the video? Again, **this hardware is 100% optional**—an iPad on a stand or any browser works great—but everything from the video is documented and ready to use:

- **[`docs/VIDEO-577-BUILD.md`](docs/VIDEO-577-BUILD.md)** — Full walkthrough covering the Waveshare 27" capacitive touch monitor, Raspberry Pi 5 (8GB), Keyestudio ReSpeaker 2-Mic Pi HAT v1.0 (`wm8960-soundcard` overlay), PipeWire split HDMI-speaker / HAT-mic routing, Wayland Chromium kiosk flags, and Linux Voice Assistant pairing.
- **[`examples/video-577-pi-and-ha/wall/`](examples/video-577-pi-and-ha/wall/)** — Generic, env-driven `setup-pi.sh` (supports `--dry-run`), `kiosk.service`, `pipewire-wall.sh`, `lva_launch.py` (`WALL_ONE_ASK=1` + `cancel_run`), and `probe_cancel.py`.
- **[`examples/video-577-pi-and-ha/home-assistant/pat-and-zone-mode.yaml`](examples/video-577-pi-and-ha/home-assistant/pat-and-zone-mode.yaml)** — Ready-to-import Home Assistant `script.zone_mode` and `rest_command` webhooks for Pat's 3 voice webhook doors (`/api/m/grocery/dinner/voice`, `/api/m/calendar/countdowns/voice`, `/api/m/calendar/events/voice`) plus `/api/m/tasks/zone-mode/start` (using a parent-bound `tasks:keeper` token with `{"via": "voice"}`). **Setup → Voice (Pat)** now makes the token and fills this package in for you.

---

## Privacy, Network Traffic & LAN Security

The Burrow stores all durable data in a single local SQLite file (`var/burrow.sqlite`) and exports human-readable Markdown and JSON snapshots via `bun run export` (or **Setup → Backup & move**). It contains **zero analytics, zero tracking beacons, and zero cloud phone-home calls**. Theme fonts and pictures are bundled with the app.

| Destination | Env Keys | When Called |
|---|---|---|
| **None (Default Demo / Standalone Mode)** | *(none, or `BURROW_DEMO_MODE=off`)* | **Zero outbound network requests.** Calendar, Tasks, Groceries, Owlery, Pensieve, Map, Music, and Remembrall run 100% locally. Demo mode is on by default when integrations are unconfigured; setting `BURROW_DEMO_MODE=off` disables all sample demo data immediately. |
| **Google Calendar API** (`oauth2.googleapis.com`, `www.googleapis.com`) | `BURROW_CAL_*` | Only when configured to mirror or add events to your Google Calendar. |
| **Home Assistant / Music Assistant** (Local LAN) | `BURROW_HASS_*`, `BURROW_MUSIC_ASSISTANT_*`, `BURROW_MUSIC_SPEAKERS` | Only when configured to sync local smart-home states, weather, or speakers (live Music Assistant playback routes through Home Assistant speaker entities via `BURROW_HASS_URL` + `BURROW_HASS_TOKEN`). |
| **Immich** (Local LAN) | `BURROW_IMMICH_*` | Only when configured to pull On-This-Day family photos and faces from your local Immich server. |
| **Optional AI Providers** (`server/ai.ts`: Anthropic, OpenAI, Gemini) | `BURROW_ANTHROPIC_KEY` (`ANTHROPIC_API_KEY`), `BURROW_OPENAI_KEY` (`OPENAI_API_KEY`), `BURROW_GEMINI_KEY` (`GEMINI_API_KEY`) | Only when explicitly configured and an admin triggers Remembrall study-question drafting or card illustration generation. |
| **GitHub** (`api.github.com`) | — | Only when you run `tools/nas-update.sh`, to download the version you asked for. The app itself never calls it. |

- **Reverse-Proxy & Public-Tunnel Protection (`/api/panel*` → 404)**: `/api/panel` and `/api/panel/*` unconditionally block `cf-connecting-ip` with HTTP `404` and reject reverse-proxy headers (`x-forwarded-for`, `x-real-ip`, `forwarded`, `true-client-ip`) unless `BURROW_TRUST_PROXY=1` is set for a local LAN reverse proxy.
- **Trusted Wall Subnet Fence (`BURROW_WALL_NETS`)**: All login-free wall writes (Note pad saves, Timers, Burrow Koin requests, Calendar wall adds, Map/Music device controls, and Pat voice webhooks) and full photo album browsing are restricted to source IPs listed in `BURROW_WALL_NETS` (defaulting to loopback `127.0.0.1,::1` when unset, and supporting the `private` / `lan` shorthand for RFC1918 private networks such as `192.168.1.1/24` or `10.0.0.1/8`). The Docker Compose file sets `127.0.0.1,::1,private`; change it at **Setup → Network & server**. See [`SECURITY.md`](SECURITY.md) for details.
- **Secrets stay secret**: tokens and keys saved at the desk are encrypted with `var/settings.key` (mode 600), are write-only, and never appear in an export, a settings bundle, the activity log or a server log.
- **Change `admin123` first**: the desk keeps showing *First steps* until you do.

---

## Useful Commands

```bash
bun start                        # Start the server on http://0.0.0.0:7780
bun run dev                      # Start with hot reload
bun run build                    # Build the React client (client/dist)
bun run seed                     # New house: the admin account (admin / admin123) and the shared content; seeds data/family.local.json if present
bun run seed --demo              # The same, with the demo family from data/family.json
bun run reset-family --yes       # Checkpoint WAL, archive var/burrow.sqlite, and reseed cleanly
bun run verify-custom            # Validate family config, Map rooms/SVGs, CSS tokens, AGENTS.md, and TypeScript
bunx tsc --noEmit                # Typecheck server, client, shared, and tools
bun test                         # Run the test suite
bun run export                   # Export all durable tables to human-readable Markdown/JSON
bun run restore-drill            # Rebuild a fresh DB from export/ and verify every table matches
bun run roundtrip                # Prove export -> restore -> export is byte-identical
bun run snapshot                 # Verified SQLite snapshot to ~/Backups/burrow (BURROW_BACKUP), with settings.key beside it
bash tools/nas-update.sh main    # Docker hosts: install main, a branch or pr/N from GitHub, rebuild and check it answers
```

---

## License

Released under the **[MIT License](LICENSE)** (`Copyright (c) 2026 NetworkChuck`). Fork it, point your AI at [`PROMPTS.md`](PROMPTS.md) (which writes your personal family roster to gitignored `data/family.local.json`), and make it your family's own.
