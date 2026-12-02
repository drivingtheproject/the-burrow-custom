/**
 * Taking someone out of the house (Keeper's Desk · Setup, M3).
 *
 * Two ways, chosen by what the person has done:
 *
 *  - ARCHIVE is the ordinary way and is the desk's existing "disable": the
 *    person can no longer sign in and drops off every roster and wall card,
 *    and everything they did stays (Burrow Koin's ledger is append-only by
 *    design, and a letter keeps its sender).
 *
 *  - DELETE FOR GOOD is for a person added by mistake: only when every row
 *    that names them is setup (a session, a PIN, a deck they were added to, a
 *    home speaker) rather than history. Anything else and the desk says what
 *    the history is and offers archiving instead.
 *
 * The references are found by asking SQLite for every foreign key to `users`,
 * plus the columns that name a person without one (listed below). A table
 * added later with a foreign key is history until someone says otherwise,
 * which is the safe way to be wrong.
 */
import type { DB } from '../db.ts';
import { conflict } from '../lib/http.ts';

/** Rows that only set a person up, and go with them. `table.column`. */
const SETUP: ReadonlySet<string> = new Set([
  'sessions.user_id',
  'login_attempts.user_id',
  'bell_seen.user_id',
  'module_grants.user_id',
  'deck_members.user_id',
  'review_state.user_id',
  'verse_state.user_id',
  'scheduler_prefs.user_id',
  'scheduler_params.user_id',
  'scriptorium_deck_members.user_id',
  'scriptorium_card_state.user_id',
  'scriptorium_person_limits.user_id',
  'scriptorium_params.user_id',
  'scriptorium_finished_days.user_id',
  'scriptorium_undo.user_id',
  'scriptorium_undo_state.user_id',
  'tasks_pins.user_id',
  'tasks_pin_attempts.user_id',
  'tasks_wall_sessions.user_id',
  'tasks_wall_sessions.by_person',
  'tasks_people.user_id',
  'tasks_koin_people.user_id',
  'music_home_speakers.user_id',
  'music_last_room.user_id',
  'music_recents.user_id',
  'music_play_records.user_id',
  'wellness_daily.user_id',
  'pensieve_faces.user_id',
  'pensieve_people.user_id',
  'calendar_countdown_hidden.person_id',
  'calendar_countdown_hidden.hidden_by',
]);

/** Columns that name a person with no foreign key. Exact match unless `like`. */
const UNKEYED: readonly { table: string; column: string; like?: true }[] = [
  { table: 'reviews', column: 'user_id' },
  { table: 'scriptorium_answers', column: 'user_id' },
  { table: 'scriptorium_answers', column: 'by_user' },
  { table: 'scriptorium_actions', column: 'user_id' },
  { table: 'scriptorium_actions', column: 'by_user' },
  { table: 'scriptorium_params', column: 'user_id' },
  { table: 'scriptorium_undo_state', column: 'user_id' },
  { table: 'scriptorium_notes', column: 'created_by' },
  { table: 'scriptorium_notes', column: 'updated_by' },
  { table: 'scriptorium_decks', column: 'created_by' },
  { table: 'scriptorium_verses', column: 'created_by' },
  { table: 'scriptorium_deck_members', column: 'added_by' },
  { table: 'scriptorium_deck_options', column: 'updated_by' },
  { table: 'scriptorium_undo_options', column: 'updated_by' },
  { table: 'scriptorium_meaning_drafts', column: 'edited_by' },
  { table: 'scriptorium_meaning_drafts', column: 'approved_by' },
  { table: 'scriptorium_person_limits', column: 'set_by' },
  { table: 'scriptorium_pile_saves', column: 'by_user' },
  { table: 'scriptorium_switch', column: 'switched_by' },
  { table: 'draft_sets', column: 'created_by' },
  { table: 'guided_events', column: 'user_id' },
  { table: 'guided_barriers', column: 'user_id' },
  { table: 'owlery_care', column: 'user_id' },
  { table: 'owlery_letters', column: 'audience' },
  { table: 'login_attempts', column: 'user_id' },
  { table: 'tasks_tasks', column: 'who', like: true },
  { table: 'map_entities', column: 'placed_by', like: true },
  { table: 'map_entities', column: 'named_by', like: true },
];

/** How a Keeper reads each kind of history. */
const WORDS: Readonly<Record<string, string>> = {
  tasks_events: 'task marks',
  tasks_koin: 'Burrow Koin ledger rows',
  tasks_pardons: 'excused days',
  tasks_tasks: 'task lists they are on',
  tasks_zone_girls: 'Zone Mode turns',
  tasks_zone_sessions: 'Zone Mode sessions',
  owlery_letters: 'letters',
  owlery_owls: 'an owl',
  owlery_care: 'owl care',
  grocery_items: 'grocery items',
  grocery_item_requests: 'grocery requests',
  grocery_dinners: 'dinners planned',
  calendar_countdowns: 'countdowns',
  calendar_wall_events: 'calendar events',
  calendar_feeds: 'a calendar feed',
  music_hearts: 'favourite songs',
  reviews: 'study answers',
  scriptorium_answers: 'study answers',
  scriptorium_actions: 'study actions',
  guided_sessions: 'guided study',
  guided_days: 'guided study days',
  guided_passages: 'guided passages',
  guided_events: 'guided study',
  agent_tokens: 'agent keys bound to them',
  media: 'uploaded pictures',
  notes: 'notes written',
  decks: 'decks made',
};

export type Reference = { table: string; column: string; rows: number; setup: boolean };
export type History = {
  /** Every row that names the person, setup and history alike. */
  references: Reference[];
  /** The history, in words: "12 task marks". Empty means they can be deleted for good. */
  history: string[];
  deletable: boolean;
};

function tables(db: DB): string[] {
  return db
    .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'users'")
    .all()
    .map((row) => row.name);
}

function columnsOf(db: DB, table: string): Set<string> {
  return new Set(db.query<{ name: string }, []>(`PRAGMA table_info("${table}")`).all().map((row) => row.name));
}

/** Every (table, column) that can name a person, keyed or not. */
export function personColumns(db: DB): { table: string; column: string; like: boolean }[] {
  const out = new Map<string, { table: string; column: string; like: boolean }>();
  const present = new Set(tables(db));
  for (const table of present) {
    for (const key of db.query<{ table: string; from: string }, []>(`PRAGMA foreign_key_list("${table}")`).all()) {
      if (key.table === 'users') out.set(`${table}.${key.from}`, { table, column: key.from, like: false });
    }
  }
  for (const extra of UNKEYED) {
    if (!present.has(extra.table) || !columnsOf(db, extra.table).has(extra.column)) continue;
    out.set(`${extra.table}.${extra.column}`, { table: extra.table, column: extra.column, like: extra.like === true });
  }
  return [...out.values()];
}

export function personHistory(db: DB, userId: string): History {
  const references: Reference[] = [];
  for (const { table, column, like } of personColumns(db)) {
    const rows =
      db
        .query<{ n: number }, [string]>(`SELECT COUNT(*) AS n FROM "${table}" WHERE "${column}" ${like ? 'LIKE' : '='} ?`)
        .get(like ? `%${userId}%` : userId)?.n ?? 0;
    if (rows > 0) references.push({ table, column, rows, setup: SETUP.has(`${table}.${column}`) });
  }
  // `sessions.acting_as` is someone else's session looking as this person: setup, it ends.
  for (const ref of references) if (ref.table === 'sessions' && ref.column === 'acting_as') ref.setup = true;
  const counts = new Map<string, number>();
  for (const ref of references.filter((candidate) => !candidate.setup)) {
    const words = WORDS[ref.table] ?? `rows in ${ref.table}`;
    counts.set(words, Math.max(counts.get(words) ?? 0, ref.rows));
  }
  const history = [...counts].map(([words, rows]) => (/^an? /.test(words) ? words : `${rows} ${words}`));
  return { references, history, deletable: history.length === 0 };
}

/**
 * Remove the person and their setup rows, in one transaction. Refused, naming
 * the history, when there is any; refused too if SQLite finds a reference this
 * file does not know about, so nothing dangles.
 */
export function deletePerson(db: DB, userId: string): { removed: Reference[] } {
  return db.transaction(() => {
    const found = personHistory(db, userId);
    if (!found.deletable) {
      throw conflict(`they have history in the house (${found.history.join(', ')}); archive them instead`);
    }
    for (const ref of found.references) {
      if (ref.table === 'sessions' && ref.column === 'acting_as') {
        db.query('DELETE FROM sessions WHERE acting_as = ?').run(userId);
      } else {
        db.query(`DELETE FROM "${ref.table}" WHERE "${ref.column}" = ?`).run(userId);
      }
    }
    try {
      // guests: Keeper-only route: deleting a person for good is the Keeper's Desk's own act
      db.query('DELETE FROM users WHERE id = ?').run(userId);
    } catch (error) {
      if (String((error as Error).message).includes('FOREIGN KEY')) {
        throw conflict('something else in the house still names them; archive them instead');
      }
      throw error;
    }
    return { removed: found.references };
  }).immediate();
}
