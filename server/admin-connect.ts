/**
 * The Keeper's Desk · Setup, M5: the other connections, tested and connected
 * from the page.
 *
 *   POST /api/admin/connect/music-assistant/probe   { url?, token? }
 *   POST /api/admin/connect/photos/probe            { url?, key? }        (Immich)
 *   POST /api/admin/connect/ai/probe                { provider, key? }    (anthropic | openai | gemini)
 *   POST /api/admin/connect/calendar/start          { feed }              (family | work | wall)
 *   POST /api/admin/connect/calendar/finish         { url }               the address Google sent the browser to
 *
 * A probe tries what was typed (or, left out, what is in use now), writes
 * nothing and never answers with the secret it was given. Each answer is a
 * headline and a line of detail, in words.
 *
 * The calendar connect is `tools/calendar-auth.ts` without a terminal. Google
 * lets a "Desktop app" OAuth client redirect to a loopback address, so the
 * consent page sends the browser to http://127.0.0.1:8788/?code=…; on a phone
 * nothing answers there, but the address bar holds the code. The Keeper pastes
 * that address back here and the server finishes the exchange with the PKCE
 * verifier it kept, checks the grant exactly as the tool does, and saves the
 * refresh token as a sealed desk setting.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { DB } from './db.ts';
import { actorRef } from './actor.ts';
import { audit } from './audit.ts';
import type { Actor } from './auth.ts';
import { boundedHABytes } from './ha.ts';
import { badRequest, forbidden, notFound } from './lib/http.ts';
import { now } from './lib/ids.ts';
import { applyStoredSettings } from './admin-settings.ts';
import { normalizeSetting, SETTING_BY_KEY } from './settings/registry.ts';
import { writeStored } from './settings/store.ts';
import { exchangeAuthorizationCode, readWithAccessToken } from './modules/calendar/google.ts';
import { oauthClientFor, wallClientFrom } from './modules/calendar/feeds.ts';
import { wallRoleAllowed } from './modules/calendar/write/wall-role.ts';
import {
  accessProofUrl,
  buildAuthUrl,
  CALENDAR_LIST_URL,
  DEFAULT_PORT,
  pkcePair,
  readCalendarList,
  readTokenResponse,
  redirectOutcome,
  redirectUri,
  tokenExchangeBody,
  type CalendarChoice,
} from '../tools/calendar-auth.ts';

type BodyReader = <T>() => Promise<T>;
type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 8_000;
const MAX_BYTES = 1024 * 1024;

/** The transport for the probes (Music Assistant, Immich, the AI providers); a test hands in its own. */
let probeFetch: Fetch = (input, init) => fetch(input, init);
export function configureProbeFetchForTests(next: Fetch | null): void {
  probeFetch = next ?? ((input, init) => fetch(input, init));
}

export type Probe = { ok: boolean; headline: string; detail: string; tested_at: string };

class Refusal extends Error {}

function typed(key: string, raw: unknown, current: string | undefined): string {
  if (raw === undefined || raw === null || raw === '') return (current ?? '').trim();
  return normalizeSetting(SETTING_BY_KEY.get(key)!, raw);
}

async function readJson(url: string, init: RequestInit, what: string): Promise<unknown> {
  let response: Response;
  try {
    response = await probeFetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    const host = new URL(url).host;
    throw new Refusal((error as Error)?.name === 'TimeoutError'
      ? `${host} did not answer within ${TIMEOUT_MS / 1000} seconds`
      : `could not reach ${host}: check the address and that ${what} is running`);
  }
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel();
    throw new Refusal(`${what} refused the key (${response.status})`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Refusal(`${what} answered ${response.status}`);
  }
  try {
    return JSON.parse(new TextDecoder().decode(await boundedHABytes(response, MAX_BYTES)));
  } catch {
    throw new Refusal(`${what} answered, but not with the JSON it should`);
  }
}

async function probe(run: () => Promise<{ headline: string; detail: string }>): Promise<Probe> {
  const tested_at = now();
  try {
    return { ok: true, ...(await run()), tested_at };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, headline: 'Not connected', detail: error.message, tested_at };
    throw error;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function probeMusicAssistant(input: Record<string, unknown>): Promise<Probe> {
  return probe(async () => {
    const url = typed('BURROW_MUSIC_ASSISTANT_URL', input.url, process.env.BURROW_MUSIC_ASSISTANT_URL);
    const token = typed('BURROW_MUSIC_ASSISTANT_TOKEN', input.token, process.env.BURROW_MUSIC_ASSISTANT_TOKEN);
    if (!url) throw new Refusal('no address yet: type where Music Assistant answers');
    if (!token) throw new Refusal('no token yet: paste a Music Assistant token');
    const info = record(await readJson(new URL('/api', new URL(url).origin).toString(), {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message_id: randomUUID(), command: 'info' }),
    }, 'Music Assistant'));
    const version = typeof info.server_version === 'string' ? info.server_version : null;
    return {
      headline: `Connected · Music Assistant${version ? ` ${version}` : ''}`,
      detail: typeof info.server_id === 'string' ? `Server ${info.server_id}.` : 'The server answered the token.',
    };
  });
}

export function probePhotos(input: Record<string, unknown>): Promise<Probe> {
  return probe(async () => {
    const url = typed('BURROW_IMMICH_URL', input.url, process.env.BURROW_IMMICH_URL);
    const key = typed('BURROW_IMMICH_KEY', input.key, process.env.BURROW_IMMICH_KEY);
    if (!url) throw new Refusal('no address yet: type where the photo server answers');
    if (!key) throw new Refusal('no API key yet: make one in the photo server under Account settings');
    const base = `${url.replace(/\/+$/, '')}/api`;
    const headers = { 'x-api-key': key, accept: 'application/json' };
    const ping = record(await readJson(`${base}/server/ping`, { headers: { accept: 'application/json' } }, 'the photo server'));
    if (ping.res !== 'pong') throw new Refusal('that address answered, but not as the photo server does');
    const me = record(await readJson(`${base}/users/me`, { headers }, 'the photo server'));
    const version = record(await readJson(`${base}/server/version`, { headers }, 'the photo server'));
    const people = record(await readJson(`${base}/people?withHidden=false&size=1`, { headers }, 'the photo server'));
    const v = [version.major, version.minor, version.patch].every((part) => typeof part === 'number')
      ? ` ${version.major}.${version.minor}.${version.patch}` : '';
    const who = typeof me.name === 'string' && me.name ? me.name : typeof me.email === 'string' ? me.email : 'the key';
    const total = typeof people.total === 'number' ? people.total : null;
    return {
      headline: `Connected · Immich${v}`,
      detail: `Signed in as ${who}${total !== null ? ` · ${total} ${total === 1 ? 'person' : 'people'} named in the library` : ''}.`,
    };
  });
}

const AI_PROVIDERS = {
  anthropic: {
    key: 'BURROW_ANTHROPIC_KEY',
    name: 'Anthropic',
    request: (key: string) => ['https://api.anthropic.com/v1/models?limit=100', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } }] as const,
  },
  openai: {
    key: 'BURROW_OPENAI_KEY',
    name: 'OpenAI',
    request: (key: string) => ['https://api.openai.com/v1/models', { headers: { authorization: `Bearer ${key}` } }] as const,
  },
  gemini: {
    key: 'BURROW_GEMINI_KEY',
    name: 'Gemini',
    request: (key: string) => ['https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', { headers: { 'x-goog-api-key': key } }] as const,
  },
} as const;

export function probeAi(input: Record<string, unknown>): Promise<Probe> {
  const provider = AI_PROVIDERS[input.provider as keyof typeof AI_PROVIDERS];
  if (!provider) throw badRequest('provider is anthropic, openai or gemini');
  return probe(async () => {
    const key = typed(provider.key, input.key, process.env[provider.key]);
    if (!key) throw new Refusal(`no ${provider.name} key yet`);
    const [url, init] = provider.request(key);
    const answer = record(await readJson(url, { headers: { ...init.headers, accept: 'application/json' } }, provider.name));
    const list = Array.isArray(answer.data) ? answer.data : Array.isArray(answer.models) ? answer.models : [];
    return { headline: `Connected · ${provider.name}`, detail: `The key works; it can see ${list.length} model${list.length === 1 ? '' : 's'}.` };
  });
}

// ── Google Calendar, from a phone ────────────────────────────────────────────

export type CalendarFeedChoice = 'family' | 'work' | 'wall';
type Pending = { feed: CalendarFeedChoice; verifier: string; clientId: string; clientSecret: string; calendar: string | null; by: string; expires: number };

const PENDING_MS = 15 * 60_000;
const pending = new Map<string, Pending>();

const TOKEN_KEY: Record<CalendarFeedChoice, string> = {
  family: 'BURROW_CAL_FAMILY_REFRESH_TOKEN',
  work: 'BURROW_CAL_WORK_REFRESH_TOKEN',
  wall: 'BURROW_CAL_WALL_REFRESH_TOKEN',
};

function sweep(at = Date.now()): void {
  for (const [state, entry] of pending) if (entry.expires <= at) pending.delete(state);
}

export function startCalendarConnect(actor: Actor, input: Record<string, unknown>): { auth_url: string; redirect_uri: string; feed: CalendarFeedChoice; expires_in_minutes: number } {
  if (actor.kind !== 'user' || actor.via) throw forbidden('a grown-up connects a calendar while signed in as themselves');
  const feed = input.feed;
  if (feed !== 'family' && feed !== 'work' && feed !== 'wall') throw badRequest('feed is family, work or wall');
  let client: { clientId: string; clientSecret: string } | null;
  let calendar: string | null = null;
  if (feed === 'wall') {
    client = wallClientFrom(process.env)?.client ?? null;
    calendar = process.env.BURROW_CAL_FAMILY_CALENDAR_ID?.trim() || null;
    if (!calendar) throw badRequest('connect the family calendar and choose it first: the wall adds events to that calendar');
  } else {
    client = oauthClientFor(feed);
  }
  if (!client) throw badRequest('save the OAuth client ID and secret first (a Google Cloud "Desktop app" client)');
  sweep();
  const state = randomBytes(18).toString('base64url');
  const { verifier, challenge } = pkcePair();
  pending.set(state, { feed, verifier, clientId: client.clientId, clientSecret: client.clientSecret, calendar, by: actor.user.id, expires: Date.now() + PENDING_MS });
  return {
    auth_url: buildAuthUrl({ clientId: client.clientId, port: DEFAULT_PORT, challenge, state, mode: feed === 'wall' ? 'wall' : 'read' }),
    redirect_uri: redirectUri(DEFAULT_PORT),
    feed,
    expires_in_minutes: PENDING_MS / 60_000,
  };
}

export type CalendarConnected = { feed: CalendarFeedChoice; saved: string; calendars: CalendarChoice[]; role?: string };

export async function finishCalendarConnect(db: DB, actor: Actor, input: Record<string, unknown>): Promise<CalendarConnected> {
  if (actor.kind !== 'user' || actor.via) throw forbidden('a grown-up connects a calendar while signed in as themselves');
  if (typeof input.url !== 'string' || !input.url.trim()) throw badRequest('paste the whole address Google sent you to');
  let landed: URL;
  try {
    landed = new URL(input.url.trim());
  } catch {
    throw badRequest('that is not an address: copy the whole thing from the address bar, starting http://127.0.0.1');
  }
  sweep();
  const state = landed.searchParams.get('state') ?? '';
  const entry = pending.get(state);
  if (!entry) throw badRequest('that sign-in is not one this desk started, or it is more than 15 minutes old: start again');
  if (entry.by !== actor.user.id) throw forbidden('finish the sign-in you started yourself');
  const outcome = redirectOutcome(landed, state);
  if (outcome.kind === 'error') {
    pending.delete(state);
    throw badRequest(`Google said ${outcome.error}: start again`);
  }
  if (outcome.kind !== 'code') throw badRequest('that address has no code in it: copy it after approving, from the page Google sent you to');
  pending.delete(state);

  let minted;
  let calendars: CalendarChoice[] = [];
  let role: string | undefined;
  try {
    minted = readTokenResponse(
      await exchangeAuthorizationCode(tokenExchangeBody({ code: outcome.code, verifier: entry.verifier, clientId: entry.clientId, clientSecret: entry.clientSecret, port: DEFAULT_PORT })),
      entry.feed === 'wall' ? 'wall' : 'read',
    );
    if (entry.feed === 'wall') {
      const proof = await readWithAccessToken(accessProofUrl(entry.calendar!), minted.accessToken);
      const answer = record(proof.body);
      const found = proof.ok && typeof answer.accessRole === 'string' ? answer.accessRole : undefined;
      if (!wallRoleAllowed(found)) {
        throw new Error(found
          ? `that account's role on the family calendar is ${found}; share the calendar with it as "Make changes to events", never one that manages sharing`
          : `Google refused that account on the family calendar (${proof.status}); check the share`);
      }
      role = found;
    } else {
      calendars = readCalendarList((await readWithAccessToken(CALENDAR_LIST_URL, minted.accessToken)).body);
    }
  } catch (error) {
    throw badRequest((error as Error).message);
  }

  const key = TOKEN_KEY[entry.feed];
  db.transaction(() => {
    writeStored(db, SETTING_BY_KEY.get(key)!, minted.refreshToken, actorRef(actor), now());
    audit(db, actor, 'admin.calendar.connect', key, { feed: entry.feed, calendars: calendars.length, ...(role ? { role } : {}) });
  })();
  applyStoredSettings(db);
  return { feed: entry.feed, saved: key, calendars, ...(role ? { role } : {}) };
}

/** Tests only. */
export function forgetCalendarConnectsForTests(): void {
  pending.clear();
}

export async function handleConnect(db: DB, actor: Actor, req: Request, sub: string, body: BodyReader): Promise<unknown> {
  const input = async () => {
    const value = await body<unknown>();
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  };
  if (req.method === 'POST') {
    if (sub === '/connect/music-assistant/probe') return probeMusicAssistant(await input());
    if (sub === '/connect/photos/probe') return probePhotos(await input());
    if (sub === '/connect/ai/probe') return probeAi(await input());
    if (sub === '/connect/calendar/start') return startCalendarConnect(actor, await input());
    if (sub === '/connect/calendar/finish') return finishCalendarConnect(db, actor, await input());
  }
  throw notFound('no such admin route');
}
