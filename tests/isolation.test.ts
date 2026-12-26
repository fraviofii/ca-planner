/**
 * Um usuário nunca vê nem altera o que é de outro.
 *
 * Os dados são da Ana; quem chama é o Beto, com os ids dela. Toda rota de /api tem de
 * aparecer em CALLS: uma rota nova sem caso aqui derruba o teste.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dbFor } from "@test-server/db";
import { prisma } from "@test-server/prisma";
import { dayToDate } from "@test-shared/dates";
import { createSession, sessionCookie } from "@test-server/auth/sessions";
import { accessOf } from "@/with-user";
import { TOOLS } from "@test-server/assistant/tools";
import { connect, newKey } from "./assistant-helpers";
import { raw, seed } from "./helpers";

let cookie = "";

const API = path.resolve(import.meta.dirname, "../apps/api/src/app/api");
const routes = readdirSync(API, { recursive: true, encoding: "utf8" })
  .filter((f) => path.basename(f) === "route.ts")
  .map((f) => path.dirname(f).split(path.sep).join("/"))
  .sort();
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const load = (route: string): Promise<Record<string, unknown>> => import(path.join(API, route, "route.ts"));

type Call = { query?: string; body?: unknown; id?: string };
const planBody = { day: "2026-09-08", description: "x", amountCents: -1 };

/** "rota MÉTODO" → chamadas com ids da Ana. Vazio = a rota não recebe ids; só é lida. */
const CALLS: Record<string, Call[]> = {
  "accounts GET": [],
  "accounts/[id] PATCH": [{ id: "cc", body: { name: "invadida", ignored: true } }],
  "cashflow GET": [{ query: "accountId=cc" }],
  "categories GET": [],
  "categories POST": [{ body: { name: "Nova", groupId: "g1" } }],
  "categories/[id] PATCH": [{ id: "aluguel", body: { name: "invadida" } }, { id: "aluguel", body: { groupId: "g2" } }],
  "categories/[id] DELETE": [{ id: "aluguel" }],
  "category-groups POST": [],
  "category-groups/[id] PATCH": [{ id: "g1", body: { name: "invadida" } }],
  "category-groups/[id] DELETE": [{ id: "g1" }],
  "config GET": [],
  "connections GET": [],
  "connections POST": [],
  "connections/[id] PATCH": [{ id: "con1", body: { nickname: "invadida" } }],
  "connections/[id] DELETE": [{ id: "con1" }],
  "connections/[id]/sync POST": [{ id: "con1", body: {} }],
  "connections/sync-all POST": [],
  "import POST": [],
  "plan GET": [],
  "plan POST": [{ body: { ...planBody, categoryId: "aluguel" } }, { body: { ...planBody, accountId: "cc" } }],
  "plan/[id] GET": [{ id: "p-alu", query: "day=2026-09-08" }],
  "plan/[id] PATCH": [{ id: "p-alu", body: planBody }, { id: "p-alu", body: { ...planBody, scope: "future" } }],
  "plan/[id] DELETE": [{ id: "p-alu", query: "day=2026-09-08&scope=one" }, { id: "p-uni", query: "day=2026-09-25" }],
  "plan/[id]/status PATCH": [{ id: "p-alu", body: { day: "2026-09-08", status: "DONE" } }],
  "plan-match PUT": [{ body: { transactionId: "t-luz", itemId: null } }, { body: { transactionId: "t-luz", itemId: "p-alu", day: "2026-09-08" } }],
  "plan-match DELETE": [{ query: "transactionId=t-alu" }],
  "settings/pluggy GET": [],
  "settings/pluggy PUT": [],
  "settings/pluggy DELETE": [],
  "summary GET": [{ query: "accountId=cc" }],
  "transactions GET": [{ query: "accountId=cc" }, { query: "categoryId=aluguel" }],
  "transactions/[id] PATCH": [{ id: "t-luz", body: { notes: "invadida" } }],
  "transactions/bulk POST": [{ body: { ids: ["t-luz"], isTransfer: true } }],
  "transactions/export GET": [{ query: "format=csv&accountId=cc" }, { query: "format=csv&categoryId=aluguel" }],
};

const dump = async () =>
  JSON.stringify([
    await prisma.connection.findMany({ where: { userId: "ana" }, orderBy: { id: "asc" } }),
    await prisma.account.findMany({ where: { userId: "ana" }, orderBy: { id: "asc" } }),
    await prisma.categoryGroup.findMany({ where: { userId: "ana" }, orderBy: { id: "asc" } }),
    await prisma.category.findMany({ where: { userId: "ana" }, orderBy: { id: "asc" } }),
    await prisma.transaction.findMany({ where: { userId: "ana" }, orderBy: { id: "asc" } }),
    await prisma.setting.findMany({ where: { userId: "ana" }, orderBy: { key: "asc" } }),
    await prisma.planItem.findMany({ where: { userId: "ana" }, orderBy: { id: "asc" } }),
    await prisma.planItemException.findMany({ orderBy: { id: "asc" } }),
    await prisma.planMatch.findMany({ orderBy: { id: "asc" } }),
  ]);

/** Tudo que identifica os dados da Ana e não pode aparecer numa resposta ao Beto. */
const SECRETS = /Santander|ACME|Imobili|Conta corrente|Poupan|Cart[ãa]o|Aluguel|Moradia|Feira|"(cc|pp|con1|g1|t-\w+|p-\w+)"/;

beforeEach(async () => {
  process.env.CA_PLANNER_MODE = "server";
  await seed("ana");
  await prisma.user.create({ data: { id: "beto", name: "Beto", email: "beto@x.test", passwordHash: "x" } });
  cookie = sessionCookie(await createSession({ id: "beto", passwordHash: "x" }, null)).split(";")[0]!;
  await prisma.planMatch.create({ data: { transactionId: "t-alu", itemId: "p-alu", day: dayToDate("2026-09-08") } });
  await prisma.setting.create({ data: { userId: "ana", key: "pluggy.clientId", value: "cliente-da-ana" } });
  vi.stubGlobal("fetch", async () => { throw new Error("rede proibida nos testes"); });
});

/** Rotas que não leem finanças: quem pode chamá-las, e só. Testadas em auth.test.ts. */
const OTHER: Record<string, string> = {
  "about GET": "public",
  "health GET": "public",
  "auth/me GET": "public",
  "auth/login POST": "public",
  "auth/logout POST": "public",
  "auth/link POST": "public",
  "auth/link/check POST": "public",
  "auth/password PUT": "account",
  "auth/sessions GET": "account",
  "auth/sessions DELETE": "account",
  "admin/users GET": "admin",
  "admin/users POST": "admin",
  "admin/users/[id] PATCH": "admin",
  "admin/users/[id] DELETE": "admin",
  "admin/users/[id]/link POST": "admin",
  // Testadas em assistant.test.ts; o que o assistente lê, em TOOL_CALLS.
  "assistants GET": "user",
  "assistants POST": "user",
  "assistants DELETE": "user",
  "assistants/enabled PUT": "admin",
  "mcp POST": "assistant",
};

it("toda rota tem um nível de acesso e um caso aqui; sem sessão, só as públicas atendem", async () => {
  const found: Record<string, string | undefined> = {};
  for (const route of routes) {
    const mod = await load(route);
    for (const method of METHODS.filter((m) => m in mod)) {
      const access = accessOf(mod[method]);
      found[`${route} ${method}`] = access;
      if (access === "public") continue;
      const body = method === "GET" ? undefined : {};
      for (const headers of [{}, { cookie: "ca_planner_session=inventado" }]) {
        const r = await raw(mod[method], `/api/${route}`, { method, body, params: { id: "x" }, headers: headers as Record<string, string> });
        expect(r.status, `${route} ${method} sem sessão`).toBe(401);
      }
    }
  }
  expect(found).toEqual({ ...Object.fromEntries(Object.keys(CALLS).map((k) => [k, "user"])), ...OTHER });
});

describe("com os ids da Ana, o Beto recebe o mesmo que com ids inexistentes, e nada muda", () => {
  const cases = Object.entries(CALLS).flatMap(([key, calls]) => (calls.length ? calls : [{} as Call]).map((c) => [`${key} ${JSON.stringify(c)}`, key, c] as const));
  it.each(cases)("%s", async (_label, key, c) => {
    const [route, method] = key.split(" ") as [string, string];
    const handler = (await load(route))[method];
    const send = async (swap: (s: string) => string) => {
      const body = c.body === undefined ? (method === "GET" || method === "DELETE" ? undefined : {}) : JSON.parse(swap(JSON.stringify(c.body)));
      const r = await raw(handler, `/api/${route}?${swap(c.query ?? "")}`, { method, body, params: { id: swap(c.id ?? "") }, headers: { cookie } });
      return { status: r.status, text: await r.text() };
    };
    const before = await dump();
    const theirs = await send((s) => s);
    expect(await dump()).toBe(before);
    expect(theirs.text).not.toMatch(SECRETS);
    if (!c.query && !c.body && !c.id) return;
    const missing = await send((s) => s.replace(/\b(cc|con1|g1|g2|aluguel|t-luz|t-alu|p-alu|p-uni)\b/g, "nada"));
    expect(theirs.status).toBe(missing.status);
    expect(theirs.text.replace(/"cc"/g, '"nada"')).toBe(missing.text);
  });
});

/** Ferramenta de assistente → chamadas com ids da Ana. Vazio = só recebe datas. */
const TOOL_CALLS: Record<string, Array<Record<string, unknown>>> = {
  get_overview: [],
  search_transactions: [{}, { accountId: "cc" }, { categoryId: "aluguel" }, { text: "Imobili" }],
  get_spending_summary: [{ from: "2026-08-01", to: "2026-09-30" }, { from: "2026-08-01", to: "2026-09-30", accountId: "cc" }],
  get_month_plan: [],
  get_cash_flow: [{}, { accountId: "cc" }],
  list_categories: [],
  list_upcoming_payments: [{ days: 60 }],
};

it("toda ferramenta de assistente tem um caso aqui, e a chave do Beto não lê nada da Ana", async () => {
  expect(Object.keys(TOOL_CALLS).sort()).toEqual(Object.keys(TOOLS).sort());
  const bot = await connect(await newKey("beto"));
  const before = await dump();
  for (const [name, calls] of Object.entries(TOOL_CALLS)) {
    for (const args of calls.length ? calls : [{}]) {
      const label = `${name} ${JSON.stringify(args)}`;
      const theirs = await bot.use(name, args);
      expect(theirs.text, label).not.toMatch(SECRETS);
      const missing = await bot.use(name, JSON.parse(JSON.stringify(args).replace(/"(cc|aluguel)"/g, '"nada"')));
      expect(theirs, label).toEqual(missing);
    }
  }
  expect(await dump()).toBe(before);
});

it("a mesma conta conjunta pode existir para os dois, sem um sobrescrever o outro", async () => {
  const beto = dbFor("beto");
  const { upsertTransaction } = await import("@test-server/sync");
  const acc = await beto.account.create({ data: { userId: "beto", externalId: "ext-cc", name: "Conjunta" } });
  const n = { externalId: "ext-t-alu", day: "2026-09-10", amountCents: -5, description: "do Beto", counterparty: null, providerCategory: null, providerType: null, status: null, raw: "{}" };
  const before = await dump();
  expect(await upsertTransaction(beto, acc.id, n)).toBe("created");
  expect(await upsertTransaction(beto, acc.id, n)).toBe("updated");
  expect(await dump()).toBe(before);
});

describe("cliente restrito", () => {
  const beto = () => dbFor("beto") as any;

  it("não liga registro próprio a registro alheio", async () => {
    const mine = await beto().account.create({ data: { userId: "beto", externalId: "b", name: "B" } });
    const tx = await beto().transaction.create({ data: { userId: "beto", externalId: "b", accountId: mine.id, date: new Date(), amountCents: 1, description: "b" } });
    await expect(beto().transaction.update({ where: { id: tx.id }, data: { accountId: "cc" } })).rejects.toThrow();
    await expect(beto().transaction.updateMany({ where: {}, data: { categoryId: "aluguel" } })).rejects.toThrow("não encontrado");
    await expect(beto().transaction.create({ data: { userId: "beto", externalId: "c", accountId: "cc", date: new Date(), amountCents: 1, description: "c" } })).rejects.toThrow();
    await expect(beto().planMatch.create({ data: { transactionId: tx.id, itemId: "p-alu" } })).rejects.toThrow();
    await expect(beto().planItemException.create({ data: { itemId: "p-alu", day: new Date() } })).rejects.toThrow();
  });

  it("o próprio filtro da consulta não escapa do dono", async () => {
    expect(await beto().transaction.findMany({ where: { OR: [{ id: "t-alu" }, {}] } })).toEqual([]);
    expect(await beto().transaction.findUnique({ where: { id: "t-alu", OR: [{ userId: "ana" }] } })).toBeNull();
    expect(await beto().planMatch.count()).toBe(0);
    expect((await beto().transaction.aggregate({ _sum: { amountCents: true } }))._sum.amountCents).toBeNull();
    expect((await beto().transaction.deleteMany()).count).toBe(0);
  });

  it("vale também dentro de uma transação", async () => {
    await expect(beto().$transaction((tx: any) => tx.planItem.update({ where: { id: "p-alu" }, data: { description: "x" } }))).rejects.toThrow();
    expect(await beto().$transaction((tx: any) => tx.planItem.count())).toBe(0);
  });

  it("recusa o que não conhece: outro dono, usuários, SQL, escrita aninhada", async () => {
    const db = beto();
    await expect(db.categoryGroup.create({ data: { userId: "ana", name: "x" } })).rejects.toThrow("dono");
    await expect(db.account.updateMany({ where: {}, data: { userId: "ana" } })).rejects.toThrow("dono");
    await expect(db.user.findMany()).rejects.toThrow("fora do alcance");
    await expect(db.$queryRaw`SELECT * FROM "Transaction"`).rejects.toThrow("fora do alcance");
    await expect(db.$executeRawUnsafe(`DELETE FROM "Transaction"`)).rejects.toThrow("fora do alcance");
    await expect(db.category.update({ where: { id: "x" }, data: { transactions: { connect: { id: "t-alu" } } } })).rejects.toThrow("aninhada");
    await expect(db.setting.createMany({ data: [] })).rejects.toThrow("não prevista");
    expect(() => dbFor("")).toThrow();
  });
});

it("só o núcleo de acesso usa o cliente sem restrição", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const allowed = ["admin/import-db.ts", "auth/assistants.ts", "auth/sessions.ts", "auth/users.ts", "db.ts", "owner.ts"].map((f) => `packages/core/src/server/${f}`);
  const users = ["apps/api/src", "packages/core/src"].flatMap((dir) =>
    readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".ts"))
      .map((f) => path.posix.join(dir, f.split(path.sep).join("/")))
      .filter((f) => !f.endsWith("server/prisma.ts") && /from "[^"]*\/prisma"|new PrismaClient/.test(readFileSync(path.join(root, f), "utf8"))),
  );
  expect(users.sort()).toEqual(allowed);
});
