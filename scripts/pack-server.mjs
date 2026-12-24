/**
 * Confere e limpa o servidor standalone antes de ele ser empacotado.
 *
 * O Next copia os .env que encontra para dentro do standalone. Eles não podem viajar no
 * app: apontam para o banco desta máquina e é onde as credenciais da Pluggy poderiam estar.
 */
import { existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./env.mjs";

const STANDALONE = path.join(ROOT, "apps/api/.next/standalone");
for (const required of [path.join(STANDALONE, "apps/api/server.js"), path.join(ROOT, "apps/web/out/index.html")]) {
  if (!existsSync(required)) {
    console.error(`Não encontrado: ${path.relative(ROOT, required)}. Rode \`npm run build\` antes.`);
    process.exit(1);
  }
}

for (const dir of [STANDALONE, path.join(STANDALONE, "apps/api")]) {
  for (const name of readdirSync(dir).filter((n) => n.startsWith(".env"))) {
    rmSync(path.join(dir, name));
    console.log("removido do servidor empacotado →", path.relative(STANDALONE, path.join(dir, name)));
  }
}
