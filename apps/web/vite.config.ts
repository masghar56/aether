import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  envDir: "../..", // share the root .env (only VITE_* vars reach the client)
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Only the matched packages go in a group, not everything they import (viem stays in
          // the app's own vendor chunks).
          includeDependenciesRecursively: false,
          groups: [
            // The Coinbase SDK and the packages only it uses, fenced into one lazy chunk. Left to
            // itself the bundler put modules the app shares (zustand, viem/ox/@noble) into the
            // SDK's chunk, so every page preloaded the ~100 kB (gzip) SDK.
            {
              name: "coinbase-sdk",
              test: /[/]node_modules[/](@coinbase|preact|idb-keyval|readable-stream|bn\.js|semver|clsx|eth-block-tracker|eth-json-rpc-filters|@metamask)[/]/,
            },
          ],
        },
      },
    },
  },
});
