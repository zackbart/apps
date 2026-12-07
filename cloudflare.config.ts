import { defineConfig } from 'cf/config'

export default defineConfig({
  worker: {
    name: 'lotr-reader',
    compatibilityDate: '2026-11-13',
    assets: { notFoundHandling: 'none' },
    domains: ['lotr.triiq.xyz'],
    workersDev: false,
  },
})
