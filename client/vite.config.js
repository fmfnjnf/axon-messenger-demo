/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  // ── Vitest config ─────────────────────────────────────────────────────────
  // jsdom is the default environment for component tests; pure-logic tests
  // pay no penalty since they don't touch the DOM. globals: true exposes
  // `test` / `expect` etc. without imports (matches the server convention
  // so test files look the same on both sides of the codebase). The setup
  // file wires up @testing-library/jest-dom matchers for every test.
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test/setup.js',
    css: true,
  },
  // Use React's automatic JSX runtime at the esbuild level too. Source
  // components (.jsx) use the automatic runtime and never import React;
  // under Vitest the babel transform from @vitejs/plugin-react isn't always
  // applied to source modules pulled in by a test, so their module-level
  // JSX fell back to esbuild's classic runtime and threw "React is not
  // defined" on import. Production is unaffected — plugin-react/babel
  // transforms .jsx before esbuild sees it, so esbuild has no JSX left to
  // touch; this only changes how esbuild handles any JSX that reaches it.
  esbuild: {
    jsx: 'automatic',
  },
  // CSS minification is disabled because every available minifier
  // (Vite's default esbuild AND Lightning CSS — both verified) strips
  // the whitespace between adjacent filter functions in a
  // `<filter-function-list>`, producing output like
  // `blur(20px)saturate(160%)` with no space. Chrome's CSS parser
  // requires that whitespace per the Filter Effects Module spec and
  // rejects the entire value as invalid — `backdrop-filter` then
  // silently no-ops on desktop Chromium and the glass nav on /about
  // renders without blur. Mobile WebKit/Blink were more lenient about
  // parsing the squished form, which is why the bug was platform-split.
  //
  // The minifiers ALSO dedupe identical-value declarations, dropping
  // the unprefixed `backdrop-filter` and keeping only
  // `-webkit-backdrop-filter`. Both bugs disappear with cssMinify off.
  //
  // The size cost is small in practice — gzip collapses CSS whitespace
  // efficiently — and CSS is a thin slice of the total bundle. If this
  // ever becomes a real perf concern, the alternative is to post-process
  // the output bundle to restore the whitespace, or to switch to a
  // single-filter value in source (e.g. drop the saturate).
  build: {
    cssMinify: false,
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // Registration is handled explicitly in main.jsx
      injectRegister: null,
      registerType: 'autoUpdate',

      // Precache all static assets emitted by the build
      includeAssets: ['favicon.svg', 'icons.svg', 'icons/*.svg'],

      manifest: {
        name: 'AXON Messenger', // Было: 'MAX Messenger'
        short_name: 'AXON',
        description: 'Fast, secure real-time messaging',
        theme_color: '#080C16',
        background_color: '#080C16',
        display: 'standalone',
        orientation: 'portrait-primary',
        scope: '/',
        start_url: '/',
        icons: [
          {
            src: '/icons/icon-192.svg',
            sizes: '192x192',
            type: 'image/svg+xml',
          },
          {
            src: '/icons/icon-512.svg',
            sizes: '512x512',
            type: 'image/svg+xml',
          },
          {
            src: '/icons/icon-512.svg',
            sizes: '512x512',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },

      // Use our hand-written src/sw.js; workbox injects the precache manifest into it
      strategies: 'injectManifest',
      srcDir:     'src',
      filename:   'sw.js',

      injectManifest: {
        // Precache all JS, CSS, HTML, SVG, and font assets
        globPatterns: ['**/*.{js,css,html,svg,woff,woff2}'],
      },
    }),
  ],
});
