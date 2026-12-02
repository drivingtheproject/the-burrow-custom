/**
 * Add a person, everything at once (Keeper's Desk · Setup, M3).
 *
 * Before this, a new child took five screens: the desk for the profile and
 * password, the wall settings for a PIN and for earning Koin, the Remembrall
 * for decks, Music for a home speaker. Here it is one request, and it is all
 * or nothing: every slow step (hashing the password and the PIN, checking the
 * PIN is nobody else's) happens first, then one transaction writes the person
 * and every extra. If any part is refused, no part is kept.
 */
import type { DB } from '../db.ts';
import {
  assertPassword,
  createUser,
  hashSecret,
  setGrants,
  type Actor,
  type CreateUserInput,
  type User,
} from '../auth.ts';
import { audit } from '../audit.ts';
import { badRequest, forbidden } from '../lib/http.ts';
import { now } from '../lib/ids.ts';
import { passphrase, readBranding } from '../seed.ts';
import { pinHashFor } from '../modules/tasks/pin.ts';
import { addMember, ensureStates, ensureVerseStates } from '../modules/scriptorium/index.ts';
import { studySwitched } from '../modules/scriptorium/study/state.ts';
import { addDeckMember, listDecks } from '../modules/scriptorium/study/store.ts';
import { ROOM_NAMES, roomId } from '../modules/music/store.ts';

export type OnboardDeck = { id: string; name: string };
export type OnboardOptions = {
  decks: OnboardDeck[];
  speakers: { id: string; name: string }[];
  coin_name: string;
  /** A suggested first password, never stored: the page may offer it. */
  suggested_password: string;
};

/** The decks a new person can join, from whichever Remembrall the house runs. */
export function onboardDecks(db: DB): OnboardDeck[] {
  if (studySwitched(db)) return listDecks(db).map((deck) => ({ id: deck.id, name: deck.name }));
  return db
    .query<{ id: string; name: string }, []>('SELECT id, name FROM decks ORDER BY name')
    .all();
}

export function onboardOptions(db: DB): OnboardOptions {
  return {
    decks: onboardDecks(db),
    speakers: Object.entries(ROOM_NAMES).map(([id, name]) => ({ id, name })),
    coin_name: readBranding().coinName,
    suggested_password: passphrase(),
  };
}

type Plan = {
  profile: CreateUserInput;
  secret: string;
  generated: boolean;
  pin: string | null;
  earns: boolean | null;
  decks: string[];
  speaker: string | null;
  grants: string[] | null;
};

function plan(db: DB, input: Record<string, unknown>): Plan {
  const role = input.role;
  if (role !== 'admin' && role !== 'member' && role !== 'guest') throw badRequest('choose a keeper, a family member or a guest');
  const generated = input.generate_password === true;
  const secret = generated ? passphrase() : input.secret;
  assertPassword(secret);

  const profile: CreateUserInput = {
    name: input.name as string,
    username: input.username as string,
    role,
    auth_kind: 'password',
    glyph: input.glyph as string,
    birthday: (input.birthday as string | null | undefined) ?? null,
    blurb: (input.blurb as string | null | undefined) ?? null,
    ...(input.sort !== undefined ? { sort: input.sort as number } : {}),
    ...(input.pronoun !== undefined ? { pronoun: input.pronoun as CreateUserInput['pronoun'] } : {}),
    ...(input.called !== undefined && input.called !== '' ? { called: input.called as string } : {}),
  };

  const family = role !== 'guest';
  const pin = input.pin === undefined || input.pin === null || input.pin === '' ? null : input.pin;
  if (pin !== null && !family) throw badRequest('a guest has no wall PIN');
  if (pin !== null && typeof pin !== 'string') throw badRequest('a PIN is four digits');

  let earns: boolean | null = null;
  if (input.earns_koin !== undefined) {
    if (typeof input.earns_koin !== 'boolean') throw badRequest('earns_koin is true or false');
    if (input.earns_koin && role !== 'member') throw badRequest('only the kids earn');
    earns = role === 'member' ? input.earns_koin : null;
  }

  const rawDecks = input.decks ?? [];
  if (!Array.isArray(rawDecks) || rawDecks.some((deck) => typeof deck !== 'string')) throw badRequest('decks must be a list');
  if (rawDecks.length && !family) throw badRequest('a guest joins no decks');
  const known = new Set(onboardDecks(db).map((deck) => deck.id));
  const decks = [...new Set(rawDecks as string[])];
  const missing = decks.find((deck) => !known.has(deck));
  if (missing) throw badRequest('one of those decks is not on the shelf any more');

  let speaker: string | null = null;
  if (input.home_speaker !== undefined && input.home_speaker !== null && input.home_speaker !== '') {
    if (!family) throw badRequest('a guest has no home speaker');
    speaker = roomId(input.home_speaker);
  }

  let grants: string[] | null = null;
  if (input.grants !== undefined) {
    if (family) throw badRequest('only a guest is given parts of the house');
    if (!Array.isArray(input.grants)) throw badRequest('grants must be a list');
    grants = input.grants as string[];
  }

  return { profile, secret: secret as string, generated, pin: pin as string | null, earns, decks, speaker, grants };
}

export type OnboardResult = { user: User; password: string | null };

/**
 * Create the person and every extra in one go. Only a grown-up signed in as
 * themselves may: a PIN opens a child's list and her shop, and Burrow Koin is
 * set by a parent on a phone, never by an agent token or someone viewing as
 * another (the rules the Tasks routes hold, ISC-89/134/147).
 */
export async function onboardPerson(db: DB, actor: Actor, input: unknown): Promise<OnboardResult> {
  if (actor.kind !== 'user' || actor.via) throw forbidden('a grown-up adds people while signed in as themselves');
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw badRequest('say who should live here');
  const steps = plan(db, input as Record<string, unknown>);

  // The slow parts first, outside the transaction. A new person is in no one's
  // roster yet, so the PIN is checked against the whole family.
  const secretHash = await hashSecret(steps.secret);
  const pinHash = steps.pin !== null ? await pinHashFor(db, '', steps.pin) : null;

  const at = now();
  const user = db.transaction(() => {
    const created = createUser(db, steps.profile, secretHash);
    if (pinHash) db.query('INSERT INTO tasks_pins (user_id, pin_hash) VALUES (?, ?)').run(created.id, pinHash);
    if (steps.earns !== null) {
      db.query('INSERT INTO tasks_koin_people (user_id, earns, set_by, set_at) VALUES (?, ?, ?, ?)')
        .run(created.id, Number(steps.earns), actor.user.id, at);
    }
    if (steps.decks.length) {
      if (studySwitched(db)) {
        for (const deck of steps.decks) addDeckMember(db, deck, created.id, actor.user.id, at);
      } else {
        for (const deck of steps.decks) addMember(db, deck, created.id);
        ensureStates(db, created.id);
        ensureVerseStates(db, created.id);
      }
    }
    if (steps.speaker) db.query('INSERT INTO music_home_speakers (user_id, room) VALUES (?, ?)').run(created.id, steps.speaker);
    if (steps.grants) setGrants(db, created.id, steps.grants);
    audit(db, actor, 'admin.person.onboard', created.id, {
      name: created.name,
      role: created.role,
      glyph: created.glyph,
      pin: pinHash !== null,
      ...(steps.earns !== null ? { earns: steps.earns } : {}),
      decks: steps.decks.length,
      ...(steps.speaker ? { speaker: steps.speaker } : {}),
      ...(steps.grants ? { grants: steps.grants.length } : {}),
      password: steps.generated ? 'made by the desk' : 'typed by a keeper',
    });
    return created;
  }).immediate();

  return { user, password: steps.generated ? steps.secret : null };
}
