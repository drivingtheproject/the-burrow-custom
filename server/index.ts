// The Keeper's Desk settings come first (Setup, M1): they are laid over
// `process.env` before any other file of the app is imported, so a module that
// reads its configuration at import time, or when its lane starts, sees what
// the Keeper saved. Everything else is imported afterwards, on purpose.
import { defaultDbPath } from './db.ts';
import { pendingFreshStart, readCarried, runFreshStart } from './family/fresh-boot.ts';
import { preloadLine, preloadSettings } from './settings/boot.ts';

const DB_PATH = defaultDbPath();

// A Keeper's "start fresh" (Setup, M3) is read before the old database closes for good.
let fresh: ReturnType<typeof pendingFreshStart> = null;
try {
  fresh = pendingFreshStart(DB_PATH);
} catch (error) {
  console.error(`Start fresh · ignored an unreadable request: ${(error as Error).message}`);
}
const carried = fresh ? readCarried(DB_PATH, fresh) : null;

const settingsLine = preloadLine(preloadSettings(DB_PATH));
if (settingsLine) console.log(settingsLine);

if (fresh && carried) {
  try {
    const backup = await runFreshStart(DB_PATH, fresh, carried);
    console.log(`Start fresh · the house was reseeded from the Keeper's Desk; the old database is kept at ${backup ?? '(none)'}`);
  } catch (error) {
    console.error(`Start fresh · FAILED, nothing more will be tried: ${(error as Error).message}`);
  }
}

const { createApp } = await import('./app.ts');
const { installShutdownGuard } = await import('./lib/shutdown.ts');
const { startModules } = await import('./modules/index.ts');
const { requestTimeoutSeconds } = await import('./lib/request-timeout.ts');

const PORT = Number(process.env.BURROW_PORT ?? process.env.PORT ?? 7780);
const TRUST = process.env.BURROW_TRUST_PROXY === '1';

/**
 * Bind the LAN, with no direct port forward (ISC-65).
 *
 * An optional cloudflared tunnel may stand in front; trusted proxy mode carries
 * its public door with Secure cookies (ISC-261), the host gate (ISC-266), and
 * the panel gate (ISC-267).
 */
const HOST = process.env.BURROW_HOST ?? '0.0.0.0';

const { db, fetch } = createApp();

// Simple setup: every house has its admin account. A brand-new house (nobody in
// it, `bun start` without a seed) gets admin / admin123; a house that already
// had people gets the account with no password, for a Keeper to set at the desk.
{
  const { ensureHouseAdmin, houseIsEmpty } = await import('./family/house-admin.ts');
  const admin = await ensureHouseAdmin(db, { defaultPassword: houseIsEmpty(db) });
  if (admin.created) {
    console.log(admin.password
      ? `House admin · sign in as "${admin.user.username}" / "${admin.password}" and change the password at the Keeper's Desk`
      : `House admin · made "${admin.user.username}" with no password yet; a Keeper sets one at the Keeper's Desk`);
  }
}

// The one place background lanes come alive. `createApp` stays inert on
// purpose, so tests, drills and scripts never acquire a ticking timer.
startModules(db);
installShutdownGuard(db);

const server = Bun.serve({
  port: PORT,
  hostname: HOST,
  async fetch(req, srv) {
    const socketIp = srv.requestIP(req)?.address ?? '127.0.0.1';
    const cf = req.headers.get('cf-connecting-ip');
    const ip = TRUST && cf ? cf : socketIp;
    const secure = TRUST && req.headers.get('x-forwarded-proto') === 'https';
    // Bun drops quiet requests after 10 seconds; bounded provider/probe waits need more time.
    const quietFor = requestTimeoutSeconds(req.method, new URL(req.url).pathname);
    if (quietFor !== null) srv.timeout(req, quietFor);
    return fetch(req, ip, secure);
  },
});

console.log(`The Burrow is open at http://${server.hostname}:${server.port}`);
