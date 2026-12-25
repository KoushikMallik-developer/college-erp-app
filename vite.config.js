import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// Share previews need an absolute image address. With VITE_SITE_URL set (https://your-domain), add the image and page tags.
const shareTags = (siteUrl) => ({
  name: 'share-tags',
  transformIndexHtml: () => (siteUrl ? [
    { tag: 'meta', attrs: { property: 'og:url', content: siteUrl } },
    { tag: 'meta', attrs: { property: 'og:image', content: `${siteUrl}/og-image.png` } },
    { tag: 'meta', attrs: { name: 'twitter:image', content: `${siteUrl}/og-image.png` } },
  ] : []),
});

export default defineConfig(({ mode }) => ({
  // Every write goes through src/lib/firestore-live.js so other users' open pages refresh.
  resolve: { alias: [{ find: /^firebase\/firestore$/, replacement: fileURLToPath(new URL('./src/lib/firestore-live.js', import.meta.url)) }] },
  plugins: [react(), tailwindcss(), shareTags(loadEnv(mode, process.cwd(), 'VITE_').VITE_SITE_URL?.replace(/\/$/, ''))],
  // Rules tests need the Firestore emulator and run through `npm run test:rules`.
  test: {
    environment: 'node', include: ['tests/**/*.test.js'], exclude: ['tests/rules/**', 'node_modules/**'],
    env: { VITE_FIREBASE_API_KEY: 'test' }, // Firebase refuses to start without a key; GitHub has no .env
    testTimeout: 20000, // the longer screen flows are slow under coverage
    // `npm test` fails when the whole of src/ drops under 95% on any measure.
    coverage: { provider: 'v8', include: ['src/**/*.{js,jsx}'], reporter: ['text', 'html'], thresholds: { lines: 95, statements: 95, functions: 95, branches: 95 } },
  },
}));
