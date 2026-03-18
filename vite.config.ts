import { defineConfig } from 'vite'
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
  optimizeDeps: {
    esbuildOptions: {
      plugins: [tanstackVirtualModules],
    },
  },
})
