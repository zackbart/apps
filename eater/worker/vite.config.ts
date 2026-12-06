import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [cloudflare({ remoteBindings: process.env.LIVE_AI === '1' })],
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  environments: {
    client: { build: { rollupOptions: { input: ['index.html', 'app.html'] } } },
  },
  server: { host: 'localhost', port: 8787, strictPort: true },
})
