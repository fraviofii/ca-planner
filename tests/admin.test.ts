/** Os comandos do servidor, rodados como quem administra roda: outro processo, banco em arquivo. */
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buildSync } from "esbuild";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { dbFor, type Db } from "@test-server/db";
import { loadPlanOccurrences } from "@test-server/plan-match-server";
import { prisma } from "@test-server/prisma";
import { clear, seed } from "./helpers";

const ROOT = path.resolve(import.meta.dirname, "..");
const LIVE = process.env.DATABASE_URL!.slice("file:".length);
let dir: string, cli: string, desktop: string;

/** Roda um comando; devolve código, saída e erro. */
function run(args: string[], stdin?: Buffer): Promise<{ code: number; out: Buffer; err: string }> {
  return new Promise((resolve) => {
    const child = execFile(process.execPath, ["--no-warnings", cli, ...args], {
      encoding: "buffer",
      maxBuffer: 64e6,
      env: { ...process.env, CA_PLANNER_MIGRATIONS_DIR: path.join(ROOT, "prisma/migrations"), CA_PLANNER_TMP_DIR: dir, NODE_PATH: path.join(ROOT, "node_modules") },
    }, (e, out, err) => resolve({ code: e ? ((e as { code?: number }).code ?? 1) : 0, out: out as unknown as Buffer, err: String(err) }));
    child.stdin!.end(stdin);
  });
}

const query = (file: string, sql: string) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare(sql).all().map((r) => ({ ...r })) as any[];
  } finally {
    db.close();
  }
};

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "ca-planner-adm-"));
  cli = path.join(dir, "admin.cjs");
  // O mesmo pacote que vai na imagem.
  buildSync({ entryPoints: [path.join(ROOT, "scripts/admin.ts")], bundle: true, platform: "node", target: "node22", external: ["@prisma/client"], outfile: cli, logLevel: "error" });
  // Um banco de desktop, com vínculo ao planejamento e credenciais.
  await seed("local");
  await prisma.planMatch.create({ data: { transactionId: "t-alu", itemId: "p-alu", day: new Date("2026-09-08") } });
  await prisma.setting.create({ data: { userId: "local", key: "pluggy.clientId", value: "segredo-do-desktop" } });
  desktop = path.join(dir, "desktop.db");
  const db = new DatabaseSync(LIVE);
  db.prepare("VACUUM INTO ?").run(desktop);
  db.close();
});

beforeEach(async () => {
  await clear();
  for (const id of ["ana", "beto"]) await prisma.user.create({ data: { id, name: id, email: `${id}@x.test`, passwordHash: "x" } });
});

describe("import-db", () => {
  it("traz tudo para a conta, com ids novos, e a mesma cópia serve para duas pessoas", async () => {
    await prisma.categoryGroup.create({ data: { id: "ja", userId: "ana", name: "Moradia", categories: { create: { id: "ja-alu", name: "Aluguel", userId: "ana" } } } });
    const before = readFileSync(desktop);
    const r = await run(["import-db", "--file", desktop, "--user", "ANA@x.test"]);
    expect(r).toMatchObject({ code: 0, err: "" });
    const total = query(desktop, `SELECT count(*) n, sum(amountCents) s FROM "Transaction"`)[0];
    expect(String(r.out)).toContain(`Transações: ${total.n} · `);
    expect(await prisma.transaction.aggregate({ where: { userId: "ana" }, _count: true, _sum: { amountCents: true } })).toEqual({ _count: total.n, _sum: { amountCents: total.s } });

    const rent = await prisma.transaction.findFirstOrThrow({ where: { userId: "ana", externalId: "ext-t-alu" }, include: { account: true, category: true, planMatch: { include: { item: true } } } });
    expect(rent).toMatchObject({ categoryId: "ja-alu", notes: "linha 1\nlinha 2", account: { name: "Conta corrente" }, planMatch: { item: { description: "Aluguel" } } });
    expect(rent.id).not.toBe("t-alu");
    expect(await prisma.setting.count()).toBe(0); // a chave é outra: credenciais não vêm
    expect(await plan(dbFor("ana"))).toEqual(await planOf(desktop));

    expect((await run(["import-db", "--file", "-", "--user", "beto@x.test"], before)).code).toBe(0);
    expect(await prisma.transaction.count()).toBe(total.n * 2);
    expect(readFileSync(desktop).equals(before)).toBe(true); // o original não muda
    expect(readdirSync(dir).filter((f) => f.startsWith(".ca-planner-"))).toEqual([]); // nem sobra cópia
  });

  it("recusa conta com dados, pessoa desconhecida, banco de servidor e arquivo que não serve, sem gravar nada", async () => {
    const junk = path.join(dir, "lixo.db");
    writeFileSync(junk, "não é um banco");
    const newer = path.join(dir, "novo.db");
    writeFileSync(newer, readFileSync(desktop));
    const db = new DatabaseSync(newer);
    db.exec(`UPDATE "_prisma_migrations" SET migration_name = '29990101000000_futuro' WHERE migration_name LIKE '%login'`);
    db.close();
    const server = path.join(dir, `servidor-${Date.now()}.db`);
    expect((await run(["backup", "--out", server])).code).toBe(0);

    for (const [file, user, why] of [
      [desktop, "eva@x.test", "Não há usuário"],
      [junk, "ana@x.test", "lixo.db"],
      [newer, "ana@x.test", "versão mais nova"],
      [server, "ana@x.test", "de um servidor"],
      [path.join(dir, "nada.db"), "ana@x.test", "não encontrado"],
    ] as const) {
      const r = await run(["import-db", "--file", file, "--user", user]);
      expect(r.code, why).toBe(1);
      expect(r.err).toContain(why);
    }
    expect(await prisma.account.count()).toBe(0);

    await prisma.account.create({ data: { userId: "ana", externalId: "x", name: "x" } });
    expect((await run(["import-db", "--file", desktop, "--user", "ana@x.test"])).err).toContain("já tem dados");
    expect(await prisma.transaction.count()).toBe(0);
  });
});

describe("backup e restore", () => {
  it("copia com o banco em uso e volta ao estado da cópia, com o servidor ainda aberto", async () => {
    await prisma.session.create({ data: { userId: "ana", tokenHash: "h" } });
    await prisma.assistantKey.create({ data: { userId: "ana", name: "x", tokenHash: "h", expiresAt: new Date("2099-01-01") } });
    const file = path.join(dir, `b-${Date.now()}.db`);
    const b = await run(["backup", "--out", file]);
    expect(b).toMatchObject({ code: 0, err: "" });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect((await run(["backup", "--out", file])).code).toBe(1); // não passa por cima

    await prisma.user.delete({ where: { id: "ana" } });
    await prisma.user.create({ data: { id: "depois", name: "depois" } });
    const r = await run(["restore", "--file", file]);
    expect(r).toMatchObject({ code: 0, err: "" });
    // Este processo está com o banco aberto desde o começo, como o servidor estaria.
    expect((await prisma.user.findMany({ orderBy: { id: "asc" } })).map((u) => u.id)).toEqual(["ana", "beto"]);
    expect(await prisma.session.count()).toBe(0);
    expect(await prisma.assistantKey.count()).toBe(0);
    const saved = readdirSync(path.dirname(LIVE)).find((f) => f.includes("antes-de-restaurar"))!;
    expect(query(path.join(path.dirname(LIVE), saved), `SELECT id FROM "User" ORDER BY id`).map((u) => u.id)).toEqual(["beto", "depois"]);
  });

  it("pela entrada e saída padrão; arquivo ruim não mexe em nada", async () => {
    const { out, code } = await run(["backup", "--stdout"]);
    expect(code).toBe(0);
    await prisma.user.delete({ where: { id: "beto" } });
    expect((await run(["restore", "--file", "-"], out.subarray(0, out.length / 2))).code).toBe(1);
    expect(await prisma.user.count()).toBe(1);
    expect((await run(["restore", "--file", "-"], out)).code).toBe(0);
    expect(await prisma.user.count()).toBe(2);
  });
});

it("user-link dá um link novo; comando errado mostra o uso", async () => {
  const r = await run(["user-link", "--user", "ana@x.test"]);
  expect(String(r.out)).toMatch(/1 hora e uma vez:\s+http:\/\/localhost:3000\/definir-senha#[\w-]{43}/);
  expect(await prisma.passwordToken.count({ where: { userId: "ana", purpose: "RESET" } })).toBe(1);
  expect((await run(["user-link", "--user", "eva@x.test"])).code).toBe(1);
  for (const args of [[], ["nada"], ["toString"], ["backup", "sobra"], ["import-db"], ["backup", "--force"]]) expect((await run(args)).code, args.join(" ")).toBe(1);
  expect(existsSync(path.join(path.dirname(LIVE), "backups"))).toBe(false);
});

/** O planejamento de dois meses como a tela mostra, sem os ids. */
async function plan(db: Db) {
  const rows = await loadPlanOccurrences(db, "2026-08-01", "2026-09-30");
  expect(rows.length).toBeGreaterThan(5);
  return rows.map((o) => JSON.stringify(o, (k, v) => (/id$/i.test(k) ? undefined : v))).sort();
}

async function planOf(file: string) {
  const { PrismaClient } = await import("@prisma/client");
  const other = new PrismaClient({ datasourceUrl: `file:${file}` });
  try {
    return await plan(other as never);
  } finally {
    await other.$disconnect();
  }
}
