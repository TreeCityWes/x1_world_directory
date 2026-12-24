import { existsSync, readFileSync } from "node:fs";
const local = new URL("../.local-program", import.meta.url);
export const program = process.env.PROGRAM || (existsSync(local) ? readFileSync(local, "utf8").trim() : null);
export const isLocal = (url) => ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
