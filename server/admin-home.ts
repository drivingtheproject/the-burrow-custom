/**
 * The Keeper's Desk · Setup, M4: Home Assistant from the page.
 *
 *   POST /api/admin/home-assistant/probe   test an address and token (typed or saved), and list
 *                                          what the pickers need: weather, scripts, speakers
 *   POST /api/admin/voice/setup            make Pat's house account and token, a Zone Mode token,
 *                                          save Pat's two settings, and hand back a ready
 *                                          Home Assistant package (the tokens shown this once)
 *
 * `app.ts` has already passed the grown-up gate. The probe writes nothing and
 * never answers with the token it was given; the voice setup audits.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DB } from './db.ts';
import { actorRef } from './actor.ts';
import { audit } from './audit.ts';
import {
  createUser,
  getUserByUsername,
  mintToken,
  revokeToken,
  setGrants,
  type Actor,
} from './auth.ts';
import { boundedHABytes } from './ha.ts';
import { badRequest, forbidden, notFound } from './lib/http.ts';
import { now } from './lib/ids.ts';
import { PAT_HOUSE_SCOPES } from './lib/pat.ts';
import { readBranding } from './seed.ts';
import { applyStoredSettings } from './admin-settings.ts';
import { normalizeSetting, SETTING_BY_KEY } from './settings/registry.ts';
import { writeStored } from './settings/store.ts';

type BodyReader = <T>() => Promise<T>;

const PROBE_TIMEOUT_MS = 6_000;
const STATES_MAX_BYTES = 32 * 1024 * 1024;

export type HAEntityOption = { id: string; name: string };
export type HAProbe =
  | {
      ok: true;
      version: string | null;
      location: string | null;
      time_zone: string | null;
      total: number;
      counts: Record<string, number>;
      weather: HAEntityOption[];
      scripts: HAEntityOption[];
      speakers: HAEntityOption[];
      tested_at: string;
    }
  | { ok: false; reason: string; status?: number; tested_at: string };

function currentHA(): { url: string; token: string } {
  return {
    url: (process.env.BURROW_HASS_URL || process.env.BURROW_HA_URL || '').trim(),
    token: (process.env.BURROW_HASS_TOKEN || process.env.BURROW_HA_TOKEN || '').trim(),
  };
}

class ProbeRefusal extends Error {
  constructor(readonly reason: string, readonly status?: number) {
    super(reason);
  }
}

async function haJson(base: string, token: string, path: string, max: number): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      redirect: 'manual',
    });
  } catch (error) {
    const host = new URL(base).host;
    const timedOut = (error as Error)?.name === 'TimeoutError';
    throw new ProbeRefusal(timedOut ? `${host} did not answer within ${PROBE_TIMEOUT_MS / 1000} seconds` : `could not reach ${host}: check the address and that Home Assistant is running`);
  }
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel();
    throw new ProbeRefusal('Home Assistant refused the token: make a new long-lived access token in your profile', response.status);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new ProbeRefusal(`Home Assistant answered ${response.status} for ${path}`, response.status);
  }
  try {
    return JSON.parse(new TextDecoder().decode(await boundedHABytes(response, max)));
  } catch {
    throw new ProbeRefusal(`Home Assistant's answer to ${path} was not the JSON it should be`);
  }
}

/** `media_player.kids_room` → `Kids Room`: a name for an entity Home Assistant left unnamed. */
function wordsOf(entityId: string): string {
  return entityId.split('.').slice(1).join('.').split('_').filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ') || entityId;
}

function entityOptions(states: { entity_id: string; attributes?: { friendly_name?: unknown } }[], domain: string): HAEntityOption[] {
  return states
    .filter((state) => state.entity_id.startsWith(`${domain}.`))
    .map((state) => ({
      id: state.entity_id,
      name: typeof state.attributes?.friendly_name === 'string' && state.attributes.friendly_name.trim()
        ? state.attributes.friendly_name.trim()
        : wordsOf(state.entity_id),
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/**
 * Ask Home Assistant who it is and what it has. A typed address or token is
 * tried as typed (normalised the way a save would); anything left out is the
 * value in use now.
 */
export async function probeHomeAssistant(input: { url?: unknown; token?: unknown }): Promise<HAProbe> {
  const tested_at = now();
  const current = currentHA();
  const url = input.url === undefined || input.url === '' ? current.url : normalizeSetting(SETTING_BY_KEY.get('BURROW_HASS_URL')!, input.url);
  const token = input.token === undefined || input.token === '' ? current.token : normalizeSetting(SETTING_BY_KEY.get('BURROW_HASS_TOKEN')!, input.token);
  if (!url) return { ok: false, reason: 'no address yet: type where Home Assistant answers', tested_at };
  if (!token) return { ok: false, reason: 'no token yet: paste a long-lived access token', tested_at };
  try {
    const hello = (await haJson(url, token, '/api/', 64 * 1024)) as { message?: unknown } | null;
    if (!hello || typeof hello !== 'object' || typeof hello.message !== 'string') {
      throw new ProbeRefusal('that address answered, but not as Home Assistant does');
    }
    const config = (await haJson(url, token, '/api/config', 1024 * 1024)) as Record<string, unknown>;
    const raw = await haJson(url, token, '/api/states', STATES_MAX_BYTES);
    if (!Array.isArray(raw)) throw new ProbeRefusal("Home Assistant's list of devices was not a list");
    const states = raw.filter(
      (state): state is { entity_id: string; attributes?: { friendly_name?: unknown } } =>
        !!state && typeof state === 'object' && typeof (state as { entity_id?: unknown }).entity_id === 'string',
    );
    const counts: Record<string, number> = {};
    for (const state of states) {
      const domain = state.entity_id.split('.')[0]!;
      counts[domain] = (counts[domain] ?? 0) + 1;
    }
    return {
      ok: true,
      version: typeof config.version === 'string' ? config.version : null,
      location: typeof config.location_name === 'string' ? config.location_name : null,
      time_zone: typeof config.time_zone === 'string' ? config.time_zone : null,
      total: states.length,
      counts,
      weather: entityOptions(states, 'weather'),
      scripts: entityOptions(states, 'script'),
      speakers: entityOptions(states, 'media_player'),
      tested_at,
    };
  } catch (error) {
    if (error instanceof ProbeRefusal) {
      return { ok: false, reason: error.reason, ...(error.status ? { status: error.status } : {}), tested_at };
    }
    throw error;
  }
}

// ── voice (Pat) ──────────────────────────────────────────────────────────────

const PACKAGE_TEMPLATE = join(import.meta.dir, '..', 'examples', 'video-577-pi-and-ha', 'home-assistant', 'pat-and-zone-mode.yaml');
const ZONE_TOKEN_NAME = 'Zone Mode (voice)';
const PAT_TOKEN_NAME = 'Pat (voice)';
const ZONE_SCOPES = ['tasks:read', 'tasks:write', 'tasks:keeper'];

export type VoiceSetupAnswer = {
  pat: { username: string; token_id: string };
  zone: { token_id: string; acts_for: string } | null;
  /** The Home Assistant package, addresses and speakers filled in. */
  package_yaml: string;
  /** The lines for Home Assistant's secrets.yaml: the tokens, shown this once. */
  secrets_yaml: string;
};

function burrowAddress(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) throw badRequest('say the address Home Assistant uses to reach The Burrow, like http://192.168.1.20:7780');
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw badRequest('the Burrow address must look like http://192.168.1.20:7780');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw badRequest('the Burrow address must start with http:// or https://');
  if (parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== '')) {
    throw badRequest('the Burrow address is just the scheme, host and port');
  }
  return `${parsed.protocol}//${parsed.host}`;
}

function optionalPlayer(raw: unknown, what: string): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string' || !/^media_player\.[a-z0-9_]+$/.test(raw.trim())) throw badRequest(`${what} must be a media_player entity`);
  return raw.trim();
}

/** The example package with this house's address and speakers in it. */
export function voicePackage(options: { address: string; speaker: string | null; tv: string | null; house: string; at: string; zone: boolean }): string {
  if (!existsSync(PACKAGE_TEMPLATE)) throw notFound('the Home Assistant package template is missing from this install');
  let text = readFileSync(PACKAGE_TEMPLATE, 'utf8').replaceAll('http://192.168.1.1:7780', options.address);
  if (options.speaker) text = text.replaceAll('media_player.kitchen_speaker', options.speaker);
  if (options.tv) text = text.replaceAll('media_player.living_room_tv', options.tv);
  const head =
    `# Generated by ${options.house}'s Keeper's Desk on ${options.at}.\n` +
    `# The Burrow is at ${options.address}. Pat's account and token are already made,\n` +
    `# and Pat's settings are saved at the desk: copy the secrets lines into secrets.yaml.\n` +
    (options.zone ? '' : `# Voice Zone Mode was not set up: leave out rest_command.burrow_zone_mode and its automation.\n`) +
    `#\n`;
  return head + text;
}

async function setupVoice(db: DB, actor: Actor, input: Record<string, unknown>): Promise<VoiceSetupAnswer> {
  if (actor.kind !== 'user' || actor.via) throw forbidden('a grown-up sets up voice while signed in as themselves');
  const address = burrowAddress(input.burrow_url);
  const speaker = optionalPlayer(input.speaker, 'the announcement speaker');
  const tv = optionalPlayer(input.tv, 'the TV');
  const withZone = input.zone_mode !== false;
  const username = normalizeSetting(SETTING_BY_KEY.get('BURROW_PAT_USERNAME')!, typeof input.username === 'string' && input.username.trim() ? input.username : (process.env.BURROW_PAT_USERNAME?.trim() || 'pat'));
  if (!username) throw badRequest("Pat's username cannot be blank");

  const at = now();
  const answer = db.transaction(() => {
    // Pat's house account: a guest with exactly the rooms her doors live in.
    let pat = getUserByUsername(db, username);
    if (pat && (pat.role !== 'guest' || pat.disabled_at)) {
      throw badRequest(`${username} is already a ${pat.disabled_at ? 'archived ' : ''}${pat.role === 'guest' ? 'guest' : 'family member'}; choose another username for Pat`);
    }
    if (!pat) {
      pat = createUser(db, { name: 'Pat', username, role: 'guest', auth_kind: 'password', glyph: '🦉', blurb: 'The house voice assistant' });
    }
    setGrants(db, pat.id, PAT_HOUSE_SCOPES.map((scope) => scope.split(':')[0]!));

    // One Pat token, one voice Zone Mode token: the last ones made here are revoked.
    const previous = process.env.BURROW_PAT_TOKEN_ID?.trim();
    if (previous) revokeToken(db, previous);
    // guests: Keeper-only route: the voice tokens this desk made before, found by name to be revoked
    const oldZone = db.query<{ id: string }, [string]>('SELECT id FROM agent_tokens WHERE name = ? AND revoked_at IS NULL').all(ZONE_TOKEN_NAME);
    for (const token of oldZone) revokeToken(db, token.id);

    const patToken = mintToken(db, PAT_TOKEN_NAME, [...PAT_HOUSE_SCOPES], pat.id);
    const zoneToken = withZone ? mintToken(db, ZONE_TOKEN_NAME, ZONE_SCOPES, actor.user.id) : null;

    const by = actorRef(actor);
    writeStored(db, SETTING_BY_KEY.get('BURROW_PAT_USERNAME')!, username, by, at);
    writeStored(db, SETTING_BY_KEY.get('BURROW_PAT_TOKEN_ID')!, patToken.id, by, at);
    if (withZone && !process.env.BURROW_ZONE_MODE_SCRIPT?.trim()) {
      writeStored(db, SETTING_BY_KEY.get('BURROW_ZONE_MODE_SCRIPT')!, 'script.zone_mode', by, at);
    }
    audit(db, actor, 'admin.voice.setup', pat.id, {
      pat_token: patToken.id,
      zone_token: zoneToken?.id ?? null,
      revoked: (previous ? 1 : 0) + oldZone.length,
      address,
    });
    return { pat, patToken, zoneToken };
  }).immediate();
  applyStoredSettings(db);

  const secrets =
    `# The Burrow's voice tokens, made ${at}. Shown once: keep this file private.\n` +
    `burrow_pat_token: "Bearer ${answer.patToken.token}"\n` +
    (answer.zoneToken ? `burrow_zone_token: "Bearer ${answer.zoneToken.token}"\n` : '');
  return {
    pat: { username, token_id: answer.patToken.id },
    zone: answer.zoneToken ? { token_id: answer.zoneToken.id, acts_for: actor.user.name } : null,
    package_yaml: voicePackage({ address, speaker, tv, house: readBranding().houseName, at, zone: answer.zoneToken !== null }),
    secrets_yaml: secrets,
  };
}

export async function handleHome(db: DB, actor: Actor, req: Request, sub: string, body: BodyReader): Promise<unknown> {
  if (sub === '/home-assistant/probe' && req.method === 'POST') {
    const input = await body<Record<string, unknown>>();
    return probeHomeAssistant(input && typeof input === 'object' ? input : {});
  }
  if (sub === '/voice/setup' && req.method === 'POST') {
    const input = await body<Record<string, unknown>>();
    return setupVoice(db, actor, input && typeof input === 'object' && !Array.isArray(input) ? input : {});
  }
  throw notFound('no such admin route');
}

/** The names the voice setup gives its tokens (the Agent keys area shows them). */
export const VOICE_TOKEN_NAMES = { pat: PAT_TOKEN_NAME, zone: ZONE_TOKEN_NAME } as const;
