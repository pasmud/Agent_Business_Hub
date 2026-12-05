import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    outDir: "dist/diagram",
    emptyOutDir: true,
    lib: {
      entry: fileURLToPath(new URL("./src/diagram-runtime.js", import.meta.url)),
      name: "AgentHubDiagram",
      formats: ["iife"],
      fileName: () => "runtime.js",
    },
  },
});
