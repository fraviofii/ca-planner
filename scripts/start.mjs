/** Sobe o servidor de produção já construído (npm run build), com o .env da raiz. */
import { existsSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./env.mjs";

const server = path.join(ROOT, "apps/api/.next/standalone/apps/api/server.js");
if (!existsSync(server)) {
  console.error("Servidor não encontrado. Rode `npm run build` antes.");
  process.exit(1);
}
process.env.CA_PLANNER_WEB_DIR ??= path.join(ROOT, "apps/web/out");
process.env.HOSTNAME = process.env.CA_PLANNER_HOST ?? "127.0.0.1"; // por padrão, só esta máquina
await import(server);
