/** Cópia, conferência e restauração do arquivo SQLite. Só o que mexe no arquivo, não nos dados. */
const { DatabaseSync, backup } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");

/** "file:/data/x.db?…" → "/data/x.db" */
function databaseFile(url = process.env.DATABASE_URL) {
  const file = (url ?? "").replace(/^file:/, "").split("?")[0];
  if (!url?.startsWith("file:") || !path.isAbsolute(file)) throw new Error("DATABASE_URL precisa ser um caminho absoluto (file:/…).");
  return file;
}

/** Confere que é um banco do CA Planner, inteiro e não mais novo que este programa. */
function checkDatabase(file, migrationsDir) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const problems = db.prepare("PRAGMA integrity_check").all().map((r) => r.integrity_check);
    if (problems[0] !== "ok") throw new Error(`arquivo danificado (${problems[0]})`);
    if (!db.prepare(`SELECT 1 FROM sqlite_master WHERE name = '_prisma_migrations'`).get()) throw new Error("não é um banco do CA Planner");
    const known = new Set(fs.readdirSync(migrationsDir));
    const applied = db.prepare(`SELECT migration_name AS name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`).all();
    if (!applied.length) throw new Error("não é um banco do CA Planner");
    if (applied.some((m) => !known.has(m.name))) throw new Error("o banco é de uma versão mais nova do CA Planner; atualize este servidor antes");
  } catch (e) {
    throw new Error(`${path.basename(file)}: ${e.message}`);
  } finally {
    db?.close();
  }
}

/** Uma cópia consistente, mesmo com o servidor usando o banco. `to` não pode existir. */
function copyDatabase(from, to) {
  if (fs.existsSync(to)) throw new Error(`${to} já existe.`);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const db = new DatabaseSync(from, { readOnly: true, timeout: 30_000 });
  try {
    db.prepare("VACUUM INTO ?").run(to);
  } finally {
    db.close();
  }
  fs.chmodSync(to, 0o600);
}

/**
 * Troca o conteúdo de `live` pelo de `from`, pela API de backup do SQLite: tudo ou nada, e
 * quem estiver com o banco aberto passa a ver o conteúdo novo.
 */
async function replaceDatabase(from, live) {
  const db = new DatabaseSync(from, { readOnly: true });
  try {
    await backup(db, live);
  } finally {
    db.close();
  }
}

module.exports = { databaseFile, checkDatabase, copyDatabase, replaceDatabase };
