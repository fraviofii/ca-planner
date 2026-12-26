/**
 * Comandos de quem cuida do servidor. Na imagem Docker: `ca-planner <comando>`; na pasta
 * do projeto: `npm run admin -- <comando>`.
 */
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { importDatabase } from "@ca-planner/core/server/admin/import-db";
import { issueUserLink, listUsers, normalizeEmail } from "@ca-planner/core/server/auth/users";
import { publicUrl } from "@ca-planner/core/server/mode";
import { prisma } from "@ca-planner/core/server/prisma";
import { applyMigrations } from "./migrate.cjs";
import { checkDatabase, copyDatabase, databaseFile, replaceDatabase } from "./sqlite.cjs";

const USAGE = `Uso: ca-planner <comando>

  backup [--out <arquivo.db>]             copia o banco, com o servidor no ar
  backup --stdout                         a mesma cópia, na saída padrão
  restore --file <arquivo.db|->           volta o servidor inteiro para uma cópia
  import-db --file <arquivo.db|-> --user <email>
                                          traz o banco do app de desktop para uma conta
  user-link --user <email>                novo link de senha (inclusive para o administrador)

"-" lê o arquivo da entrada padrão.`;

const MIGRATIONS = process.env.CA_PLANNER_MIGRATIONS_DIR || path.resolve("prisma/migrations");

const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** "<base>-20261224-103000<fim>", ou com -2, -3… se já houver um do mesmo segundo. */
function datedFile(base: string, ending = ""): string {
  const name = `${base}-${new Date().toLocaleString("sv-SE").replace(/[-:]/g, "").replace(" ", "-")}`;
  let file = name + ending;
  for (let n = 2; existsSync(file); n++) file = `${name}-${n}${ending}`;
  return file;
}

async function withTemp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  // Na imagem aponta para o volume do banco: lá /tmp é memória, e o histórico pode não caber.
  const dir = await mkdtemp(path.join(process.env.CA_PLANNER_TMP_DIR || tmpdir(), ".ca-planner-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Uma cópia do arquivo pedido, conferida e no esquema atual. O original não é tocado. */
async function prepare(file: string, dir: string): Promise<string> {
  let original = path.resolve(file);
  if (file === "-") {
    original = path.join(dir, "entrada.db");
    await pipeline(process.stdin, createWriteStream(original, { mode: 0o600 }));
  } else if (!(await stat(original).catch(() => null))?.isFile()) {
    throw new Error(`Arquivo não encontrado: ${file}`);
  }
  checkDatabase(original, MIGRATIONS);
  const copy = path.join(dir, "copia.db");
  copyDatabase(original, copy);
  applyMigrations(copy, MIGRATIONS);
  return copy;
}

const need = (value: string | undefined, option: string) => {
  if (!value) throw new Error(`Falta ${option}.\n\n${USAGE}`);
  return value;
};

const commands: Record<string, (o: { file?: string; user?: string; out?: string; stdout?: boolean }) => Promise<void>> = {
  async backup({ out, stdout }) {
    const live = databaseFile();
    if (stdout) {
      return withTemp(async (dir) => {
        const file = path.join(dir, "backup.db");
        copyDatabase(live, file);
        checkDatabase(file, MIGRATIONS);
        await pipeline(createReadStream(file), process.stdout);
      });
    }
    const file = out ? path.resolve(out) : datedFile(path.join(path.dirname(live), "backups", "ca_planner"), ".db");
    copyDatabase(live, file);
    checkDatabase(file, MIGRATIONS);
    console.log(`Cópia conferida em ${file}. A chave (${process.env.CA_PLANNER_KEY_FILE || ".secret-key"}) se guarda à parte.`);
  },

  async restore({ file }) {
    const live = databaseFile();
    const source = need(file, "--file");
    await withTemp(async (dir) => {
      const copy = await prepare(source, dir);
      // Sessões, links de senha e chaves de assistentes da época não voltam: podem ter sido revogados.
      const db = new DatabaseSync(copy);
      db.exec(`DELETE FROM "Session"; DELETE FROM "PasswordToken"; DELETE FROM "AssistantKey";`);
      db.close();
      const before = datedFile(`${live}.antes-de-restaurar`);
      if (await stat(live).catch(() => null)) {
        copyDatabase(live, before);
        console.log(`O que havia antes ficou em ${before}.`);
      }
      await replaceDatabase(copy, live);
    });
    console.log("Banco restaurado. Todos precisam entrar de novo.");
  },

  async "import-db"({ file, user }) {
    const email = need(user, "--user");
    const source = need(file, "--file");
    const report = await withTemp(async (dir) => importDatabase(await prepare(source, dir), email));
    console.log(`Importado para ${report.user}. Confira com o app de desktop:\n`);
    for (const l of report.lines) console.log(`  ${l.label}: ${l.count}${l.sumCents === undefined ? "" : ` · ${money(l.sumCents)}`}`);
    console.log("\nAs credenciais da Pluggy não vêm junto: a pessoa cadastra de novo em Conexões.");
  },

  async "user-link"({ user }) {
    const email = normalizeEmail(need(user, "--user"));
    const found = (await listUsers()).find((u) => u.email === email);
    if (!found) throw new Error(`Não há usuário com o e-mail ${user}.`);
    const { token, purpose } = await issueUserLink(found.id);
    console.log(`Link para ${found.name}, vale ${purpose === "INVITE" ? "72 horas" : "1 hora"} e uma vez:\n\n  ${publicUrl() ?? "http://localhost:3000"}/definir-senha#${token}`);
  },
};

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { file: { type: "string" }, user: { type: "string" }, out: { type: "string" }, stdout: { type: "boolean" }, help: { type: "boolean", short: "h" } },
  });
  const [name, ...rest] = positionals;
  if (values.help) return console.log(USAGE);
  if (!name || !Object.hasOwn(commands, name) || rest.length) throw new Error(USAGE);
  await commands[name]!(values);
}

main()
  .catch((e: Error) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
