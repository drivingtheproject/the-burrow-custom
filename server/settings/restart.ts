/**
 * Restarting from the desk (Keeper's Desk · Setup, M2).
 *
 * The Burrow can only offer "Restart now" when something will start it again:
 * a container with a restart policy (docker-compose.yml says
 * `restart: unless-stopped`, and Docker leaves `/.dockerenv` inside every
 * container) or a service manager the operator vouches for with
 * `BURROW_SUPERVISED=1` (systemd with `Restart=always` or `on-failure`). Run by
 * hand with `bun start`, exiting would simply switch the house off, so the
 * desk says how to restart it instead.
 *
 * The exit code is 75 (EX_TEMPFAIL): non-zero, so `Restart=on-failure` brings
 * it back too.
 */
import { existsSync } from 'node:fs';

export const RESTART_EXIT_CODE = 75;

let restarter: (() => void) | null = null;
let supervisedOverride: boolean | null = null;

export function isSupervised(): boolean {
  if (supervisedOverride !== null) return supervisedOverride;
  return process.env.BURROW_SUPERVISED?.trim() === '1' || existsSync('/.dockerenv');
}

/**
 * Leave the process so the supervisor starts a fresh one, after `delayMs` so
 * the answer to the request that asked for it is delivered first.
 */
export function scheduleRestart(delayMs = 400): void {
  const run = restarter ?? (() => process.exit(RESTART_EXIT_CODE));
  setTimeout(run, delayMs);
}

/** Tests only: stand in for the exit, and for whether a supervisor is present. */
export function configureRestartForTests(options: { restart: (() => void) | null; supervised: boolean | null }): void {
  restarter = options.restart;
  supervisedOverride = options.supervised;
}
