/**
 * tools/nas-update.sh: update The Burrow on a NAS from GitHub, and the desk's
 * line saying what is running.
 *
 * What is promised: the updater replaces the code and never the house's .env
 * or data; a failed build puts the files back; it refuses a folder that is not
 * The Burrow's and a name that is not a branch; it keeps itself when the
 * version it installs is older than it; and it stamps what it installed, which
 * Setup shows.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readDeployed } from '../server/admin-settings.ts';
import { buildWords } from '../client/src/screens/Setup.tsx';

const SCRIPT = join(import.meta.dir, '..', 'tools', 'nas-update.sh');
let tmp: string;
let docker: string;
// The health check runs while the test waits on the script, so it answers from another process.
let health: { port: number; proc: ReturnType<typeof Bun.spawn> };

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'burrow-nas-update-'));
  docker = join(tmp, 'docker');
  // A stand-in docker: records its calls; FAIL_BUILD makes `compose up` fail.
  writeFileSync(docker, `#!/bin/bash
echo "docker $*" >> "${join(tmp, 'calls.txt')}"
if [ "$1 $2" = "compose version" ]; then exit 0; fi
if [ -n "\${FAIL_BUILD:-}" ] && [ "$1" = compose ]; then echo "build exploded"; exit 1; fi
exit 0
`);
  chmodSync(docker, 0o755);
  const proc = Bun.spawn(['bun', '-e', "const s = Bun.serve({ port: 0, fetch: (r) => new URL(r.url).pathname === '/healthz' ? new Response('ok') : new Response('no', { status: 404 }) }); console.log(s.port);"], { stdout: 'pipe' });
  const reader = proc.stdout.getReader();
  const first = await reader.read();
  reader.releaseLock();
  health = { port: Number(new TextDecoder().decode(first.value).trim()), proc };
});

afterAll(() => {
  health.proc.kill();
  rmSync(tmp, { recursive: true, force: true });
});

/** A GitHub-style source archive: one folder, owner-repo-<commit>, holding a Burrow-shaped tree. */
function archive(commit: string, files: Record<string, string>, withUpdater = true): string {
  const root = join(tmp, `src-${commit}`, `drivingtheproject-the-burrow-custom-${commit}`);
  const all: Record<string, string> = {
    'docker-compose.yml': 'services: {}\n',
    Dockerfile: 'FROM scratch\n',
    'package.json': '{}\n',
    'server/index.ts': `// ${commit}\n`,
    'client/index.html': '<!doctype html>\n',
    '.env.example': '# all comments\n',
    ...(withUpdater ? { 'tools/nas-update.sh': readFileSync(SCRIPT, 'utf8') } : {}),
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const out = join(tmp, `${commit}.tar.gz`);
  const made = Bun.spawnSync(['tar', '-czf', out, '-C', join(root, '..'), `drivingtheproject-the-burrow-custom-${commit}`]);
  expect(made.exitCode).toBe(0);
  return out;
}

function run(args: string[], env: Record<string, string>, script = SCRIPT): { code: number; out: string } {
  const result = Bun.spawnSync(['bash', script, ...args], {
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', DOCKER: docker, BURROW_PORT: String(health.port), ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return { code: result.exitCode ?? -1, out: result.stdout.toString() + result.stderr.toString() };
}

describe('tools/nas-update.sh', () => {
  test('installs, keeps .env and the data, stamps what it installed, and rebuilds', () => {
    const app = join(tmp, 'house-1', 'the-burrow');
    const first = run(['main'], { BURROW_APP_DIR: app, BURROW_SOURCE_TARBALL: archive('aaaaaaa', {}) });
    expect(first.out).toContain('Done: The Burrow is running branch main at commit aaaaaaa');
    expect(first.code).toBe(0);
    expect(readFileSync(join(app, '.env'), 'utf8')).toBe('# all comments\n');
    expect(JSON.parse(readFileSync(join(app, '.deployed'), 'utf8'))).toMatchObject({ repo: 'drivingtheproject/the-burrow-custom', ref: 'main', commit: 'aaaaaaa' });
    expect(readFileSync(join(tmp, 'calls.txt'), 'utf8')).toContain(`docker compose -p the-burrow up -d --build`);

    writeFileSync(join(app, '.env'), 'BURROW_TZ=Europe/Berlin\n');
    mkdirSync(join(app, 'var'));
    writeFileSync(join(app, 'var', 'burrow.sqlite'), 'the family');
    writeFileSync(join(app, 'stale.txt'), 'gone after an update');
    const second = run(['pr/12'], { BURROW_APP_DIR: app, BURROW_SOURCE_TARBALL: archive('bbbbbbb', {}) });
    expect(second.out).toContain('running pull request #12 at commit bbbbbbb');
    expect(readFileSync(join(app, '.env'), 'utf8')).toBe('BURROW_TZ=Europe/Berlin\n');
    expect(readFileSync(join(app, 'var', 'burrow.sqlite'), 'utf8')).toBe('the family');
    expect(existsSync(join(app, 'stale.txt'))).toBe(false);
    expect(readFileSync(join(app, 'server', 'index.ts'), 'utf8')).toBe('// bbbbbbb\n');
    expect(readDeployed(join(app, '.deployed'))).toMatchObject({ ref: 'pull/12/head', commit: 'bbbbbbb' });
  });

  test('a failed build puts the files back as they were', () => {
    const app = join(tmp, 'house-2', 'the-burrow');
    expect(run(['main'], { BURROW_APP_DIR: app, BURROW_SOURCE_TARBALL: archive('ccccccc', {}) }).code).toBe(0);
    const failed = run(['feature/broken'], { BURROW_APP_DIR: app, BURROW_SOURCE_TARBALL: archive('ddddddd', {}), FAIL_BUILD: '1' });
    expect(failed.code).toBe(1);
    expect(failed.out).toContain('The build FAILED. The files are back as they were');
    expect(readFileSync(join(app, 'server', 'index.ts'), 'utf8')).toBe('// ccccccc\n');
    expect(readDeployed(join(app, '.deployed'))?.commit).toBe('ccccccc');
  });

  test('it keeps itself when the version it installs has no updater', () => {
    const app = join(tmp, 'house-3', 'the-burrow');
    expect(run(['main'], { BURROW_APP_DIR: app, BURROW_SOURCE_TARBALL: archive('eeeeeee', {}) }).code).toBe(0);
    const older = run(['old-branch'], { BURROW_SOURCE_TARBALL: archive('fffffff', {}, false) }, join(app, 'tools', 'nas-update.sh'));
    expect(older.code).toBe(0);
    expect(older.out).toContain('kept this one in tools/');
    expect(existsSync(join(app, 'tools', 'nas-update.sh'))).toBe(true);
  });

  test('it refuses a folder that is not The Burrow, a name that is not a branch, and a run with no folder', () => {
    const photos = join(tmp, 'photos');
    mkdirSync(photos, { recursive: true });
    writeFileSync(join(photos, 'holiday.jpg'), 'jpeg');
    const notOurs = run(['main'], { BURROW_APP_DIR: photos, BURROW_SOURCE_TARBALL: archive('1111111', {}) });
    expect(notOurs.code).toBe(2);
    expect(notOurs.out).toContain('not The Burrow');
    expect(existsSync(join(photos, 'holiday.jpg'))).toBe(true);

    const app = join(tmp, 'house-4', 'the-burrow');
    const injected = run(['main;rm -rf /'], { BURROW_APP_DIR: app, BURROW_SOURCE_TARBALL: archive('2222222', {}) });
    expect(injected.code).toBe(2);
    expect(injected.out).toContain('That is not a branch name');

    const piped = Bun.spawnSync(['bash', '-s', '--', 'main'], { stdin: Bun.file(SCRIPT), env: { PATH: process.env.PATH ?? '', DOCKER: docker }, stdout: 'pipe', stderr: 'pipe' });
    expect(piped.exitCode).toBe(2);
    expect(piped.stderr.toString()).toContain('Set BURROW_APP_DIR');

  });
});

describe('what the desk shows', () => {
  test('the stamp is read only when every field looks right', () => {
    const file = join(tmp, 'deployed.json');
    writeFileSync(file, JSON.stringify({ repo: 'drivingtheproject/the-burrow-custom', ref: 'pull/12/head', commit: 'c1f4d4a', updated_at: '2026-12-07T13:15:50Z' }));
    expect(readDeployed(file)).toEqual({ repo: 'drivingtheproject/the-burrow-custom', ref: 'pull/12/head', commit: 'c1f4d4a', updated_at: '2026-12-07T13:15:50Z' });
    writeFileSync(file, JSON.stringify({ repo: 'x/y', ref: 'main', commit: '<script>', updated_at: '2026-12-07T13:15:50Z' }));
    expect(readDeployed(file)).toBeNull();
    expect(readDeployed(join(tmp, 'missing.json'))).toBeNull();
  });

  test('Setup names the branch or pull request and the commit', () => {
    const now = new Date('2026-12-08T10:00:00Z');
    expect(buildWords({ repo: 'a/b', ref: 'pull/12/head', commit: 'c1f4d4a', updated_at: '2026-12-07T13:15:50Z' }, now)).toMatch(/^Running pull request #12 · c1f4d4a · updated 7 Dec, \d\d:\d\d$/);
    expect(buildWords({ repo: 'a/b', ref: 'main', commit: 'c1f4d4a', updated_at: '2025-12-07T13:15:50Z' }, now)).toMatch(/^Running main · c1f4d4a · updated 7 Dec 2025, \d\d:\d\d$/);
  });
});
