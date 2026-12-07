import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { KIT_THEMES, repaintKit } from './shared/theme-kit.ts';

const KIT_DIR = resolve(import.meta.dirname, 'client', 'public', 'wall', 'kit');

function kitFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? kitFiles(full) : name.endsWith('.svg') ? [full] : [];
  });
}

/**
 * Each house theme's copy of the wall kit (shared/theme-kit.ts): the same
 * drawings in the theme's colours, written to themes/<id>/kit/ in the build.
 */
function themeKit(): Plugin {
  return {
    name: 'burrow-theme-kit',
    apply: 'build',
    generateBundle() {
      for (const file of kitFiles(KIT_DIR)) {
        const rel = relative(KIT_DIR, file).split('\\').join('/');
        const svg = readFileSync(file, 'utf8');
        for (const theme of KIT_THEMES) {
          this.emitFile({ type: 'asset', fileName: `themes/${theme}/kit/${rel}`, source: repaintKit(svg, theme) });
        }
      }
    },
  };
}

export default defineConfig({
  root: resolve(import.meta.dirname, 'client'),
  plugins: [react(), themeKit()],
  build: {
    outDir: resolve(import.meta.dirname, 'client', 'dist'),
    emptyOutDir: true,
    // Everything the family needs must be servable from the LAN box itself.
    // No CDN, no remote font, no external asset — the app has to work with the
    // internet unplugged.
    assetsInlineLimit: 4096,
  },
});
