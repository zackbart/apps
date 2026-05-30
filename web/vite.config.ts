import { defineConfig, configDefaults } from 'vitest/config'
import tsconfigPaths from 'vite-tsconfig-paths'
import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'

// Esbuild plugin to mark TanStack Start virtual modules as external
// during dependency optimization. These are resolved by the TanStack
// Vite plugin at runtime, but esbuild's scanner doesn't know about them.
const tanstackVirtualModules = {
  name: 'tanstack-virtual-externals',
  setup(build: { onResolve: Function }) {
    const virtuals = [
      '#tanstack-router-entry',
      '#tanstack-start-entry',
      'tanstack-start-manifest:v',
      'tanstack-start-injected-head-scripts:v',
    ]
    for (const id of virtuals) {
      build.onResolve({ filter: new RegExp(`^${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }, () => ({
        path: id,
        external: true,
      }))
    }
  },
}

export default defineConfig({
  plugins: [
    tsconfigPaths({ projects: ['./tsconfig.json'] }),
    tailwindcss(),
    tanstackStart({
      // @ts-ignore — `target` is a valid TanStack Start option not in the published types
      target: 'node-server',
      tsr: {
        target: 'react',
        autoCodeSplitting: true,
        routesDirectory: './src/routes',
        generatedRouteTree: './src/routeTree.gen.ts',
      },
    }),
    viteReact(),
  ],
  // Use stable filenames for CSS so the SSR bundle's `?url` reference and
  // the emitted asset always agree, even when Railway's build cache makes
  // dist/client and dist/server slightly out of sync. JS still gets hashed
  // for cache-busting; CSS doesn't because it's loaded by the SSR-rendered
  // <link> at request time.
  build: {
    rollupOptions: {
      output: {
        assetFileNames: (info) => {
          if (info.name?.endsWith('.css')) return 'assets/[name][extname]'
          return 'assets/[name]-[hash][extname]'
        },
      },
    },
  },
  optimizeDeps: {
    esbuildOptions: {
      plugins: [tanstackVirtualModules],
    },
  },
  // The archived user-facing app lives under _archive/ — keep it out of the
  // test run so a future archived *.test.* file (with dangling #/ imports)
  // can't poison `vitest run`.
  test: {
    exclude: [...configDefaults.exclude, '_archive/**'],
  },
})
