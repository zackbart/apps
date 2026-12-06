import { bindings, defineConfig } from 'cf/config'

export default defineConfig(({ mode }) => ({
  worker: {
    name: 'eater',
    compatibilityDate: '2026-08-10',
    compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
    entrypoint: 'server/index.js',
    assets: { htmlHandling: 'auto-trailing-slash', notFoundHandling: 'none' },
    observability: { enabled: true, logs: { enabled: true, invocationLogs: true } },
    env: {
      PUBLIC_BASE_URL: bindings.text(mode === 'development' ? 'http://localhost:8787' : 'https://eater.onemany.workers.dev'),
      FIREBASE_PROJECT_ID: bindings.text('eater-748cb'),
      DEFAULT_TIMEZONE: bindings.text('America/New_York'),
      AI_MODEL: bindings.text('openai/gpt-6-luna'),
      PHOTON_EATER_USER_ID: bindings.text('dWnwu4P5Tfb9Bu0P66HBTQoxz762'),
      DB: bindings.d1({ name: 'eater-preview', id: '03f56c6e-ede4-443d-a1ff-d7f7e5e4bbbc' }),
      AI: bindings.ai({}),
      PHOTOS: bindings.r2({ name: 'eater-photos' }),
      OAUTH_KV: bindings.kv({ id: '23641fc2eba6495cb794ffb69ed5a05d' }),
      OAUTH_RATE_LIMIT: bindings.rateLimit({ namespace: '1001', simple: { limit: 20, period: 60 } }),
      FIREBASE_WEB_API_KEY: bindings.secret(),
      PHOTON_SIGNING_SECRET: bindings.secret(),
      PHOTON_ALLOWED_SENDER: bindings.secret(),
      PHOTON_BRIDGE_SECRET: bindings.secret(),
      ...(mode === 'development' ? { DEV_AUTH_USER_ID: bindings.secret(), DEV_AUTH_TOKEN: bindings.secret() } : {}),
    },
  },
}))
