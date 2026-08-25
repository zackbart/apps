import { defineConfig } from "astro/config";

export default defineConfig({
  output: "static",
  trailingSlash: "never",
  build: { format: "file" },
  // The two pages were renamed to what the header calls them. Anything still
  // pointing at the old paths — a bookmark, an older service worker cache —
  // lands in the right place.
  redirects: {
    "/lists": "/about",
    "/plan": "/about",
    "/profile": "/preferences",
  },
  vite: {
    build: {
      rollupOptions: {
        output: {
          // The analytics SDK is loaded on demand and named so the service
          // worker can keep it out of the precached shell.
          manualChunks: (id) => (id.includes("node_modules/posthog-js/") ? "posthog" : undefined),
        },
      },
    },
  },
});
