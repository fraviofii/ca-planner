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
const loopback = ["127.0.0.1", "localhost", "::1"].includes(process.env.HOSTNAME);
if (process.env.CA_PLANNER_MODE === "local" && !loopback) {
  console.error(`CA_PLANNER_HOST=${process.env.HOSTNAME} abriria os dados para a rede sem login. Use CA_PLANNER_MODE=server.`);
  process.exit(1);
}
await import(server);
