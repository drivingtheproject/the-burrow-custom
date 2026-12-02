/**
 * A plain ustar archive, written in memory (Keeper's Desk · Setup, M8).
 *
 * Just enough of POSIX ustar for the export download: regular files and the
 * directories above them, names up to 255 bytes (split into the prefix and
 * name fields at a slash), one fixed modification time so the same export
 * makes the same bytes. Every `tar` and every archive tool on Windows, macOS
 * and Linux opens it; gzip it with `Bun.gzipSync`.
 */

export type TarEntry = { path: string; bytes: Uint8Array };

const BLOCK = 512;
const encoder = new TextEncoder();

function octal(value: number, width: number): string {
  // width - 1 digits and a NUL, as ustar expects.
  return value.toString(8).padStart(width - 1, '0') + '\0';
}

function put(header: Uint8Array, offset: number, width: number, text: string): void {
  const bytes = encoder.encode(text);
  if (bytes.length > width) throw new Error(`tar field too long: ${text}`);
  header.set(bytes, offset);
}

/** `name` ≤ 100 bytes and `prefix` ≤ 155 bytes, split at a slash. */
function splitPath(path: string): { name: string; prefix: string } {
  if (encoder.encode(path).length <= 100) return { name: path, prefix: '' };
  for (let cut = path.lastIndexOf('/'); cut > 0; cut = path.lastIndexOf('/', cut - 1)) {
    const prefix = path.slice(0, cut);
    const name = path.slice(cut + 1);
    if (encoder.encode(name).length <= 100 && encoder.encode(prefix).length <= 155) return { name, prefix };
  }
  throw new Error(`a path is too long for the archive: ${path}`);
}

function header(path: string, size: number, type: '0' | '5', mtime: number): Uint8Array {
  const block = new Uint8Array(BLOCK);
  const { name, prefix } = splitPath(path);
  put(block, 0, 100, name);
  put(block, 100, 8, octal(type === '5' ? 0o755 : 0o644, 8));
  put(block, 108, 8, octal(0, 8));
  put(block, 116, 8, octal(0, 8));
  put(block, 124, 12, octal(size, 12));
  put(block, 136, 12, octal(mtime, 12));
  put(block, 148, 8, '        '); // the checksum field counts as spaces while it is summed
  put(block, 156, 1, type);
  put(block, 257, 6, 'ustar\0');
  put(block, 263, 2, '00');
  put(block, 345, 155, prefix);
  let sum = 0;
  for (const byte of block) sum += byte;
  put(block, 148, 8, sum.toString(8).padStart(6, '0') + '\0 ');
  return block;
}

/** The archive's bytes: each directory once, before its first file, then the two empty blocks that end it. */
export function tarArchive(entries: readonly TarEntry[], mtime: Date): Uint8Array {
  const seconds = Math.floor(mtime.getTime() / 1000);
  const parts: Uint8Array[] = [];
  const dirs = new Set<string>();
  for (const entry of entries) {
    if (entry.path.startsWith('/') || entry.path.split('/').some((part) => part === '..' || part === '')) {
      throw new Error(`not a relative path: ${entry.path}`);
    }
    const segments = entry.path.split('/');
    for (let i = 1; i < segments.length; i += 1) {
      const dir = `${segments.slice(0, i).join('/')}/`;
      if (dirs.has(dir)) continue;
      dirs.add(dir);
      parts.push(header(dir, 0, '5', seconds));
    }
    parts.push(header(entry.path, entry.bytes.length, '0', seconds));
    parts.push(entry.bytes);
    const pad = (BLOCK - (entry.bytes.length % BLOCK)) % BLOCK;
    if (pad) parts.push(new Uint8Array(pad));
  }
  parts.push(new Uint8Array(BLOCK * 2));
  const total = parts.reduce((n, part) => n + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
