import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        // Keep stable vendor libraries in long-lived cacheable chunks so LPM
        // releases don't force every phone/desktop to re-download React & icons.
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('react-router') || id.includes('react-dom') || id.includes('/react/') || id.includes('\\react\\')) {
            return 'vendor-react'
          }
          if (id.includes('lucide-react')) return 'vendor-icons'
          if (id.includes('i18next')) return 'vendor-i18n'
          if (id.includes('axios')) return 'vendor-http'
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        // The activity feed and the Craving Chat are WebSockets under /api/:
        // without this, `npm run dev` never carries them through to the backend.
        ws: true,
      },
      '/uploads': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: 'jsdom',
    // jsdom costs ~15 s of start-up per file (Vitest's own "environment" line
    // summed to 215 s for 18 files). The pure-function suites under lib/ and
    // xp/ don't touch the DOM: node for them, jsdom for the rest. First match
    // wins, so eventDates (reads the browser's date) stays on jsdom.
    environmentMatchGlobs: [
      ['src/lib/eventDates.test.ts', 'jsdom'],
      ['src/lib/**', 'node'],
      ['src/components/xp/**', 'node'],
    ],
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
})
