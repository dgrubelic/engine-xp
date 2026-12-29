import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { APP_TITLE } from './src/config.ts';

/** Puts the one title constant into index.html, so it is never typed twice. */
function appTitle(): Plugin {
  return {
    name: 'app-title',
    transformIndexHtml: (html) => html.replaceAll('%APP_TITLE%', APP_TITLE),
  };
}

export default defineConfig({
  plugins: [react(), appTitle()],
  // Tauri (`npm run tauri dev`) loads the dev server from this fixed port and prints its own
  // output: keep the port and do not clear the terminal.
  clearScreen: false,
  server: { port: 5173, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: {
    // XP.css ships one selector Lightning CSS rejects (`:before:not([value])`), and it is
    // already minified, so CSS minification is off; our own CSS is tiny.
    cssMinify: false,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test/setup.ts'],
  },
});
