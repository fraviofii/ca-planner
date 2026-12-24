/**
 * Aplica as migrações do Prisma sem o CLI.
 *
 * No app empacotado não existe `npx`, nem `node_modules`, nem o pacote `prisma` — só os
 * .sql que vieram junto. Então este módulo faz o que o `prisma migrate deploy` faria:
 * roda em ordem as migrações que ainda não estão no banco e grava a mesma escrituração
 * em `_prisma_migrations` (o checksum é o sha256 do arquivo, igual ao do Prisma), para o
 * `prisma migrate` do desenvolvimento continuar entendendo o mesmo banco.
 */
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const BOOKKEEPING = `CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "checksum" TEXT NOT NULL,
  "finished_at" DATETIME,
  "migration_name" TEXT NOT NULL,
  "logs" TEXT,
  "rolled_back_at" DATETIME,
  "started_at" DATETIME NOT NULL DEFAULT current_timestamp,
  "applied_steps_count" INTEGER UNSIGNED NOT NULL DEFAULT 0
)`;

/** Quantas linhas cada tabela tem e quanto somam os valores: o que uma migração não pode mudar. */
function fingerprint(db) {
  const tables = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_prisma_migrations' ORDER BY name`)
    .all()
    .map((r) => r.name);
  const out = {};
  for (const table of tables) {
    out[`${table}: linhas`] = db.prepare(`SELECT count(*) AS n FROM "${table}"`).get().n;
    const hasAmount = db.prepare(`SELECT 1 FROM pragma_table_info(?) WHERE name = 'amountCents'`).get(table);
    if (hasAmount) out[`${table}: soma`] = db.prepare(`SELECT coalesce(sum("amountCents"), 0) AS n FROM "${table}"`).get().n;
  }
  out["referências quebradas"] = db.prepare("PRAGMA foreign_key_check").all().length;
  return out;
}

/** Cópia íntegra do banco ao lado dele, antes de mexer: ca_planner.db.antes-de-<migração>-<n>. */
function backup(db, dbFile, migration) {
  let file;
  for (let n = 1; !file || fs.existsSync(file); n++) file = `${dbFile}.antes-de-${migration}-${n}`;
  db.prepare("VACUUM INTO ?").run(file);
  try {
    fs.chmodSync(file, fs.statSync(dbFile).mode & 0o777);
  } catch {
    /* Windows não tem modo POSIX */
  }
  return file;
}

/**
 * Aplica as migrações pendentes. Num banco que já tinha dados, faz antes uma cópia e
 * confere no fim que nada sumiu; tudo ou nada: qualquer erro desfaz o conjunto inteiro.
 *
 * @param {string} dbFile caminho do arquivo .db (criado se não existir)
 * @param {string} migrationsDir pasta com as subpastas de migração do Prisma
 * @returns {string[]} nomes das migrações aplicadas agora
 */
function applyMigrations(dbFile, migrationsDir) {
  if (!fs.existsSync(migrationsDir)) throw new Error(`Migrações não encontradas em ${migrationsDir}.`);
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });

  // As migrações de SQLite recriam tabelas para mudar colunas; com as chaves
  // estrangeiras ligadas isso falharia no meio. O Prisma também as desliga aqui.
  const db = new DatabaseSync(dbFile, { enableForeignKeyConstraints: false });
  try {
    db.exec(BOOKKEEPING);
    const done = new Set(
      db.prepare(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`).all().map((r) => r.migration_name),
    );
    const pending = fs
      .readdirSync(migrationsDir)
      .filter((name) => fs.existsSync(path.join(migrationsDir, name, "migration.sql")))
      .sort()
      .filter((name) => !done.has(name));
    if (!pending.length) return [];

    const copy = done.size ? backup(db, dbFile, pending[0]) : null;
    db.exec("BEGIN IMMEDIATE");
    let current = pending[0];
    try {
      const before = done.size ? fingerprint(db) : {};
      for (current of pending) {
        const sql = fs.readFileSync(path.join(migrationsDir, current, "migration.sql"), "utf8");
        db.exec(sql);
        db.prepare(
          `INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
           VALUES (?, ?, current_timestamp, ?, current_timestamp, 1)`,
        ).run(crypto.randomUUID(), crypto.createHash("sha256").update(sql).digest("hex"), current);
      }
      const after = fingerprint(db);
      const changed = Object.keys(before).filter((k) => before[k] !== after[k]);
      if (changed.length) throw new Error(`a conferência não bateu (${changed.map((k) => `${k} ${before[k]} → ${after[k]}`).join("; ")})`);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw new Error(`Migração ${current} falhou: ${e.message}. O banco ficou como estava${copy ? `; há também uma cópia em ${copy}` : ""}.`);
    }
    return pending;
  } finally {
    db.close();
  }
}

module.exports = { applyMigrations };
