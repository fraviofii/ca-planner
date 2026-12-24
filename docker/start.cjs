/** Primeiro processo do contêiner: atualiza o banco e só então abre a porta. */
const fs = require("node:fs");
const path = require("node:path");
const { applyMigrations } = require("./migrate.cjs");
const { databaseFile } = require("./sqlite.cjs");

try {
  const file = databaseFile();
  for (const dir of [path.dirname(file), path.dirname(process.env.CA_PLANNER_KEY_FILE)]) {
    try {
      fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK);
    } catch {
      throw new Error(`Sem permissão para gravar em ${dir}. Se for uma pasta sua, o dono precisa ser o usuário ${process.getuid()}: chown -R ${process.getuid()} <pasta>`);
    }
  }
  const applied = applyMigrations(file, process.env.CA_PLANNER_MIGRATIONS_DIR);
  if (applied.length) console.log(`Banco atualizado: ${applied.join(", ")}`);
} catch (e) {
  console.error(`O CA Planner não iniciou. ${e.message}`);
  process.exit(1);
}

process.env.HOSTNAME = "0.0.0.0"; // o Docker põe aqui o nome do contêiner
require("./apps/api/server.js");
