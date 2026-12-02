/**
 * Secrets at rest (Keeper's Desk · Setup, M1).
 *
 * A token the desk saves is sealed with AES-256-GCM before it reaches SQLite,
 * under a 32-byte key kept in `settings.key` beside the database (mode 600,
 * created on the first save). The key name is the additional data, so a
 * ciphertext copied onto another key's row does not open.
 *
 * What this buys: the database file, a `VACUUM INTO` snapshot or a stray copy
 * of `burrow.sqlite` does not hand over the house's tokens on its own. What it
 * does not: anyone who can read both files can read the secrets, exactly as
 * they could read `.env` today. Keep `settings.key` with the database (the
 * Docker volume holds both); lose it, and the desk reports each secret as
 * unreadable and asks for it again.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const VERSION = 'v1';
const KEY_BYTES = 32;
const IV_BYTES = 12;

/** A database with no file (`:memory:`) gets one key for the life of the process. */
let memoryKey: Buffer | undefined;

/** Where the key for the database at `dbFile` lives, or null for an in-memory database. */
export function settingsKeyPath(dbFile: string): string | null {
  const override = process.env.BURROW_SETTINGS_KEY_FILE?.trim();
  if (override) return override;
  if (!dbFile || dbFile === ':memory:') return null;
  return join(dirname(dbFile), 'settings.key');
}

function decodeKey(path: string, text: string): Buffer {
  const key = Buffer.from(text.trim(), 'base64');
  if (key.length !== KEY_BYTES) throw new Error(`${path} is not a settings key (expected ${KEY_BYTES} bytes of base64)`);
  return key;
}

/**
 * The key for this database. With `create`, a missing key file is written
 * (exclusively, so two processes never write two keys); without it, a missing
 * file is `null` and every stored secret reads as unreadable.
 */
export function settingsKey(dbFile: string, options: { create: boolean }): Buffer | null {
  const path = settingsKeyPath(dbFile);
  if (path === null) {
    if (!memoryKey && options.create) memoryKey = randomBytes(KEY_BYTES);
    return memoryKey ?? null;
  }
  if (existsSync(path)) return decodeKey(path, readFileSync(path, 'utf8'));
  if (!options.create) return null;
  mkdirSync(dirname(path), { recursive: true });
  try {
    writeFileSync(path, `${randomBytes(KEY_BYTES).toString('base64')}\n`, { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  return decodeKey(path, readFileSync(path, 'utf8'));
}

function aad(name: string): Buffer {
  return Buffer.from(`burrow-settings/${VERSION}:${name}`, 'utf8');
}

export function sealSecret(key: Buffer, name: string, plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad(name));
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64url'), tag.toString('base64url'), data.toString('base64url')].join('.');
}

/** The plaintext, or null when the key is wrong, the row was moved, or the text was damaged. */
export function openSecret(key: Buffer, name: string, sealed: string): string | null {
  const [version, iv, tag, data, ...rest] = sealed.split('.');
  if (version !== VERSION || iv === undefined || tag === undefined || data === undefined || rest.length > 0) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAAD(aad(name));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** Tests only: forget the in-memory key. */
export function forgetMemoryKeyForTests(): void {
  memoryKey = undefined;
}
