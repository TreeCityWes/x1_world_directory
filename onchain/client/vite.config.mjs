import { program } from "../scripts/config.mjs";
import { fileURLToPath } from "node:url";
export default {
  root: fileURLToPath(new URL(".", import.meta.url)),
  define: { __LOCAL_PROGRAM__: JSON.stringify(program), "process.env": {}, global: "globalThis" },
  server: {
    host: "127.0.0.1",
    port: 3333,
    fs: {
      allow: [
        fileURLToPath(new URL(".", import.meta.url)),
        fileURLToPath(new URL("../node_modules", import.meta.url)),
      ],
    },
  },
  build: {
    outDir: fileURLToPath(new URL("../dist", import.meta.url)),
    emptyOutDir: true,
    target: "es2022",
    chunkSizeWarningLimit: 1600,
  },
};
