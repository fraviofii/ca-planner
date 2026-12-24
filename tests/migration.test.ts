/** Bancos que já existem: ganham dono, com cópia antes e conferência depois. */
import { cpSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, expect, it } from "vitest";
import { applyMigrations } from "@test-migrate";

const REAL = path.resolve(import.meta.dirname, "../prisma/migrations");
const OWNERSHIP = "20261224120000_user_ownership";
let dir: string, migrations: string, file: string;

const open = (f = file) => new DatabaseSync(f);
const copies = () => readdirSync(dir).filter((f) => f.includes("antes-de"));

/** Um banco como o da versão anterior, com dados em todas as tabelas. */
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ca-planner-mig-"));
  migrations = path.join(dir, "migrations");
  file = path.join(dir, "x.db");
  mkdirSync(migrations);
  for (const m of readdirSync(REAL).filter((n) => /^\d/.test(n) && n < OWNERSHIP)) cpSync(path.join(REAL, m), path.join(migrations, m), { recursive: true });
  applyMigrations(file, migrations);
  const db = open();
  db.exec(`
    INSERT INTO "Connection"(id,itemId,nickname,updatedAt) VALUES('c','item','Banco',1);
    INSERT INTO "Account"(id,externalId,connectionId,name,balanceCents,updatedAt) VALUES('a','ea','c','Conta',100,1);
    INSERT INTO "CategoryGroup"(id,name,updatedAt) VALUES('g','Casa',1);
    INSERT INTO "Category"(id,name,groupId,updatedAt) VALUES('k','Luz','g',1);
    INSERT INTO "Transaction"(id,externalId,accountId,date,amountCents,description,categoryId,notes,updatedAt) VALUES('t1','e1','a',1,-150,'x','k','minha nota',1),('t2','e2','a',2,900,'y',NULL,NULL,1);
    INSERT INTO "Setting"(key,value,encrypted,updatedAt) VALUES('pluggy.clientId','abc',0,1);
    INSERT INTO "PlanItem"(id,description,amountCents,startDay,categoryId,accountId,status,updatedAt) VALUES('p','Luz',-150,1,'k','a','DONE',1);
    INSERT INTO "PlanItemException"(id,itemId,day,amountCents,updatedAt) VALUES('x','p',1,-160,1);
    INSERT INTO "PlanMatch"(id,transactionId,itemId,day,updatedAt) VALUES('m','t1','p',1,1);`);
  db.close();
});

const add = (name: string, sql: string) => {
  mkdirSync(path.join(migrations, name));
  writeFileSync(path.join(migrations, name, "migration.sql"), sql);
};
const addReal = () => cpSync(path.join(REAL, OWNERSHIP), path.join(migrations, OWNERSHIP), { recursive: true });

it("tudo passa a ser do usuário local, sem perder nada, e há uma cópia do antes", () => {
  addReal();
  expect(applyMigrations(file, migrations)).toEqual([OWNERSHIP]);
  const db = open();
  for (const t of ["Connection", "Account", "CategoryGroup", "Category", "Transaction", "Setting", "PlanItem"]) {
    expect({ ...db.prepare(`SELECT count(*) n, min(userId) a, max(userId) b FROM "${t}"`).get() }, t).toMatchObject({ n: t === "Transaction" ? 2 : 1, a: "local", b: "local" });
  }
  expect({ ...db.prepare(`SELECT notes, categoryId, amountCents FROM "Transaction" WHERE id='t1'`).get() }).toEqual({ notes: "minha nota", categoryId: "k", amountCents: -150 });
  expect({ ...db.prepare(`SELECT status, itemId FROM "PlanItem" JOIN "PlanMatch" ON itemId = "PlanItem".id`).get() }).toEqual({ status: "DONE", itemId: "p" });
  expect({ ...db.prepare(`SELECT email, passwordHash, role FROM "User"`).get() }).toEqual({ email: null, passwordHash: null, role: "USER" });
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  db.close();

  expect(copies()).toHaveLength(1);
  const old = open(path.join(dir, copies()[0]!));
  expect(old.prepare(`SELECT count(*) n FROM "Transaction"`).get()).toMatchObject({ n: 2 });
  old.close();
  expect(applyMigrations(file, migrations)).toEqual([]);
  expect(copies()).toHaveLength(1);
});

it.each([
  ["linhas somem", `DELETE FROM "Transaction" WHERE id='t2';`],
  ["um valor muda", `UPDATE "Transaction" SET amountCents = 1 WHERE id='t2';`],
  ["uma referência quebra", `UPDATE "Transaction" SET accountId = 'nada';`],
  ["o SQL está errado", `UPDATE "Transaction" SET amountCents = 1; ISTO NAO E SQL;`],
])("desfaz tudo se %s", (_label, sql) => {
  addReal();
  add("20270101000000_ruim", sql);
  expect(() => applyMigrations(file, migrations)).toThrow(/20270101000000_ruim falhou.*ficou como estava/s);
  const db = open();
  expect(db.prepare(`SELECT sum(amountCents) s FROM "Transaction" WHERE accountId='a'`).get()).toMatchObject({ s: 750 });
  expect(db.prepare(`SELECT name FROM sqlite_master WHERE name='User'`).get()).toBeUndefined();
  db.close();
});

it("banco novo nasce vazio, sem usuário e sem cópia", () => {
  const fresh = path.join(dir, "novo.db");
  applyMigrations(fresh, REAL);
  const db = open(fresh);
  expect(db.prepare(`SELECT count(*) n FROM "User"`).get()).toMatchObject({ n: 0 });
  db.close();
  expect(copies()).toEqual([]);
});
