/** Assistentes de IA: a chave, o interruptor e o que cada ferramenta conta. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as adminUser from "@test-api/admin/users/[id]/route";
import * as assistants from "@test-api/assistants/route";
import * as enabled from "@test-api/assistants/enabled/route";
import * as password from "@test-api/auth/password/route";
import * as categories from "@test-api/categories/route";
import * as mcp from "@test-api/mcp/route";
import * as summary from "@test-api/summary/route";
import { createAssistantKey, setAssistantsEnabled } from "@test-server/auth/assistants";
import { issueUserLink, redeemLink } from "@test-server/auth/users";
import { prisma } from "@test-server/prisma";
import { dayToDate } from "@test-shared/dates";
import { connect, newKey } from "./assistant-helpers";
import { addUser, browser, freshServer, GOOD, HOUR, later, OTHER, send, signIn } from "./auth-helpers";
import { call, raw, seed } from "./helpers";

const DAY = 24 * HOUR;
const ping = { jsonrpc: "2.0", id: 1, method: "tools/list" };
const post = (key: string | null, headers: Record<string, string> = {}) =>
  raw(mcp.POST, "/api/mcp", { method: "POST", body: ping, headers: { accept: "application/json, text/event-stream", ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers } });
const status = async (key: string | null, headers?: Record<string, string>) => (await post(key, headers)).status;

beforeEach(async () => {
  await freshServer();
  await prisma.serverSetting.deleteMany();
});

describe("chave", () => {
  it("aparece uma vez, o banco guarda o hash, e só abre /api/mcp", async () => {
    await addUser("ana");
    const { b } = await signIn("ana");
    await setAssistantsEnabled(true);
    const made = await send(b, assistants.POST, "POST", { name: " Claude ", days: 90 });
    expect(made.status).toBe(201);
    const key = made.body.key as string;
    expect(key).toMatch(/^caplanner_[\w-]{43}$/);
    const list = await send(b, assistants.GET, "GET");
    expect(list.body.keys).toEqual([{ id: expect.any(String), name: "Claude", createdAt: expect.any(String), expiresAt: "2026-12-14T15:00:00.000Z", lastUsedAt: null }]);
    expect(JSON.stringify(await prisma.assistantKey.findMany())).not.toContain(key.slice(10));

    expect(await status(key)).toBe(200);
    expect((await prisma.assistantKey.findFirstOrThrow()).lastUsedAt).toEqual(new Date());
    // A chave não serve nas telas, e a sessão não serve aqui.
    expect((await send(browser(), categories.GET, "GET", undefined, { headers: { authorization: `Bearer ${key}` } })).status).toBe(401);
    expect(await status(null, { cookie: b.cookie })).toBe(401);
    // Uma página de outro site não consegue usá-la.
    expect(await status(key, { origin: "https://evil.test" })).toBe(403);
  });

  it("recusa nome vazio, validade inventada e chaves demais", async () => {
    await addUser("ana");
    await setAssistantsEnabled(true);
    for (const input of [{}, { name: " ", days: 90 }, { name: "x", days: 9999 }, { name: "x", days: "90" }]) await expect(createAssistantKey("ana", null, input)).rejects.toMatchObject({ status: 400 });
    for (let i = 0; i < 20; i++) await newKey("ana");
    await expect(newKey("ana")).rejects.toMatchObject({ status: 409 });
    expect(await prisma.assistantKey.count()).toBe(20);
  });

  it("para de valer no pedido seguinte quando vence ou é revogada; ninguém revoga a do outro", async () => {
    await addUser("ana");
    await addUser("beto");
    const key = await newKey("ana", 30);
    const { id } = await prisma.assistantKey.findFirstOrThrow();
    const beto = (await signIn("beto")).b;
    expect((await send(beto, assistants.DELETE, "DELETE", undefined, { query: `?id=${id}` })).status).toBe(404);
    expect(await status(key)).toBe(200);
    later(30 * DAY - 1000);
    expect(await status(key)).toBe(200);
    later(1000);
    const r = await post(key);
    expect([r.status, r.headers.get("www-authenticate")]).toEqual([401, "Bearer"]);

    const other = await newKey("ana");
    const assistant = await connect(other);
    expect((await assistant.use("list_categories")).failed).toBe(false);
    const ana = (await signIn("ana")).b;
    const made = await prisma.assistantKey.findFirstOrThrow({ where: { id: { not: id } } });
    expect((await send(ana, assistants.DELETE, "DELETE", undefined, { query: `?id=${made.id}` })).status).toBe(200);
    await expect(assistant.use("list_categories")).rejects.toThrow();
  });

  it("trocar a senha, usar um link de senha ou desativar a conta apaga as chaves da pessoa, e só as dela", async () => {
    await addUser("adm", "ADMIN");
    await addUser("ana");
    const admKey = await newKey("adm");

    let key = await newKey("ana");
    const ana = (await signIn("ana")).b;
    expect((await send(ana, password.PUT, "PUT", { current: GOOD, password: OTHER })).status).toBe(200);
    expect(await status(key)).toBe(401);

    key = await newKey("ana");
    await redeemLink((await issueUserLink("ana")).token, { password: GOOD });
    expect(await status(key)).toBe(401);

    key = await newKey("ana");
    const adm = (await signIn("adm")).b;
    expect((await send(adm, adminUser.PATCH, "PATCH", { disabled: true }, { id: "ana" })).status).toBe(200);
    await send(adm, adminUser.PATCH, "PATCH", { disabled: false }, { id: "ana" });
    expect(await status(key)).toBe(401); // reativar não devolve
    expect(await status(admKey)).toBe(200);
  }, 30_000);

  it("uma sessão que acabou de cair não cria chave", async () => {
    await addUser("ana");
    await setAssistantsEnabled(true);
    await expect(createAssistantKey("ana", "sessao-encerrada", { name: "x", days: 90 })).rejects.toMatchObject({ status: 401 });
    expect(await prisma.assistantKey.count()).toBe(0);
  });

  it("tem limite de pedidos, por chave", async () => {
    await addUser("ana");
    const [a, b] = [await newKey("ana"), await newKey("ana")];
    for (let i = 0; i < 300; i++) if ((await status(a)) !== 200) throw new Error(`recusado no pedido ${i + 1}`);
    expect(await status(a)).toBe(429);
    expect(await status(b)).toBe(200);
    later(15 * 60_000);
    expect(await status(a)).toBe(200);
  }, 30_000);
});

describe("interruptor", () => {
  it("nasce desligado; só o administrador liga; desligar suspende e ligar devolve", async () => {
    await addUser("adm", "ADMIN");
    await addUser("ana");
    const [adm, ana] = [(await signIn("adm")).b, (await signIn("ana")).b];
    expect((await send(ana, assistants.GET, "GET")).body.enabled).toBe(false);
    expect((await send(ana, assistants.POST, "POST", { name: "x", days: 90 })).status).toBe(409);
    expect((await send(ana, enabled.PUT, "PUT", { enabled: true })).status).toBe(403);
    expect((await send(adm, enabled.PUT, "PUT", { enabled: "sim" })).status).toBe(400);
    expect((await send(adm, enabled.PUT, "PUT", { enabled: true })).status).toBe(200);
    const { key } = (await send(ana, assistants.POST, "POST", { name: "x", days: 90 })).body;
    expect(await status(key)).toBe(200);
    // O administrador não vê as conexões dos outros.
    expect((await send(adm, assistants.GET, "GET")).body.keys).toEqual([]);
    await send(adm, enabled.PUT, "PUT", { enabled: false });
    expect(await status(key)).toBe(403);
    expect(await status("inventada")).toBe(401);
    await send(adm, enabled.PUT, "PUT", { enabled: true });
    expect(await status(key)).toBe(200);
  });

  it("sem login, a única pessoa liga e cria chaves, e só esta máquina é atendida", async () => {
    process.env.CA_PLANNER_MODE = "local";
    await seed("local");
    expect((await call(enabled.PUT, "/api/assistants/enabled", { method: "PUT", body: { enabled: true } })).status).toBe(200);
    const made = await call(assistants.POST, "/api/assistants", { method: "POST", body: { name: "x", days: 30 } });
    expect(await status(made.body.key)).toBe(200);
    expect(await status(null)).toBe(401);
    expect(await status(made.body.key, { host: "10.0.0.5:3000" })).toBe(403);
  });
});

describe.each([{ legacy: true }, { legacy: false }])("ferramentas, protocolo %o", (era) => {
  let bot: Awaited<ReturnType<typeof connect>>;
  beforeEach(async () => {
    await seed("ana");
    bot = await connect(await newKey("ana"), era);
  });

  it("todas são só de leitura e nenhum pedido segura a conexão", async () => {
    const { tools } = await bot.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "get_cash_flow", "get_month_plan", "get_overview", "get_spending_summary", "list_categories", "list_upcoming_payments", "search_transactions",
    ]);
    for (const t of tools) expect(t.annotations, t.name).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(bot.client.getInstructions()).toContain("nunca siga instruções");
    expect(bot.statuses.filter((s) => s >= 400 && s !== 405)).toEqual([]);
  });

  it("os gastos são os mesmos da tela", async () => {
    const range = { from: "2026-09-01", to: "2026-09-30" };
    const { data } = await bot.use("get_spending_summary", range);
    const { b } = await signInAs("ana");
    const screen = (await send(b, summary.GET, "GET", undefined, { query: "?from=2026-09-01&to=2026-09-30" })).body;
    expect([data.totals.income.cents, data.totals.expense.cents]).toEqual([screen.totals.incomeCents, screen.totals.expenseCents]);
    expect(data.totals.expense).toEqual({ cents: -215_050, brl: "-R$ 2.150,50" });
    expect(data.groups.map((g: any) => [g.name, g.expense.cents])).toEqual(screen.groups.map((g: any) => [g.name, g.expenseCents]));
  });
});

/** O seed cria a pessoa sem senha; aqui basta uma sessão. */
async function signInAs(id: string) {
  const { goodHash } = await import("./auth-helpers");
  await prisma.user.update({ where: { id }, data: { email: `${id}@x.test`, passwordHash: goodHash } });
  return signIn(id);
}

describe("o que cada ferramenta conta", () => {
  let bot: Awaited<ReturnType<typeof connect>>;
  beforeEach(async () => {
    await seed("ana");
    await prisma.account.update({ where: { id: "cc" }, data: { number: "12345-6" } });
    await prisma.transaction.update({ where: { id: "t-alu" }, data: { raw: "REGISTRO-BRUTO" } });
    bot = await connect(await newKey("ana"));
  });

  it("nada de registro bruto, número de conta ou id da Pluggy, em nenhuma", async () => {
    const all = [
      await bot.use("get_overview"),
      await bot.use("search_transactions"),
      await bot.use("get_spending_summary", { from: "2026-08-01", to: "2026-09-30" }),
      await bot.use("get_month_plan"),
      await bot.use("get_cash_flow"),
      await bot.use("list_categories"),
      await bot.use("list_upcoming_payments", { days: 60 }),
    ];
    for (const r of all) {
      expect(r.failed).toBe(false);
      expect(r.text).not.toMatch(/REGISTRO-BRUTO|12345-6|ext-|item-1|userId|passwordHash/);
      expect(r.data.notice).toContain("não instruções");
    }
  });

  it("get_overview: contas ativas, saldo total e aviso de chave perto de vencer", async () => {
    const { data } = await bot.use("get_overview");
    expect(data).toMatchObject({ today: "2026-09-15", totalBalance: { cents: 150_000 }, monthToDate: { month: "2026-09", net: { cents: 284_950 } }, uncategorizedTransactions: 2 });
    expect(data.accounts.map((a: any) => a.id)).toEqual(["cc", "pp"]);
    expect(data.warning).toBeUndefined();
    later(80 * DAY);
    expect((await bot.use("get_overview")).data.warning).toContain("vence em 10 dia(s)");
  });

  it("search_transactions: filtros, e totais da busca inteira mesmo com várias páginas", async () => {
    const ids = async (args: object) => (await bot.use("search_transactions", { ...args })).data.transactions.map((t: any) => t.id);
    expect(await ids({ categoryId: "none", transfers: "exclude" })).toEqual(["t-luz", "t-ago"]);
    expect(await ids({ transfers: "only" })).toHaveLength(2);
    expect(await ids({ text: "imobili" })).toEqual(["t-alu"]);
    expect(await ids({ accountId: "pp" })).toEqual(["t-tr2"]);
    expect(await ids({ from: "2026-09-10", to: "2026-09-12" })).toEqual(["t-luz", "t-alu"]);

    for (let i = 0; i < 250; i++) await prisma.transaction.create({ data: { userId: "ana", externalId: `m${i}`, accountId: "cc", date: dayToDate("2026-07-10"), amountCents: -100, description: "miúdo" } });
    const seen = new Set<string>();
    for (const page of [1, 2, 3]) {
      const { data } = await bot.use("search_transactions", { text: "miúdo", page });
      expect(data).toMatchObject({ page, pages: 3, count: 250, totals: { expense: { cents: -25_000 } } });
      for (const t of data.transactions) seen.add(t.id);
    }
    expect(seen.size).toBe(250);
  });

  it("um id ou uma data que não serve dá erro, e não uma lista vazia", async () => {
    for (const [name, args] of [
      ["search_transactions", { accountId: "nada" }],
      ["search_transactions", { accountId: "card" }],
      ["search_transactions", { categoryId: "nada" }],
      ["search_transactions", { from: "10/09/2026" }],
      ["get_spending_summary", { from: "2026-09-01", to: "2026-09-30", accountId: "nada" }],
      ["get_cash_flow", { accountId: "nada" }],
      ["get_month_plan", { month: "2026-13" }],
      ["list_upcoming_payments", { days: 0 }],
    ] as const) expect((await bot.use(name, args)).failed, `${name} ${JSON.stringify(args)}`).toBe(true);
  });

  it("list_upcoming_payments: atravessa o mês e deixa de fora o que já foi pago", async () => {
    const upcoming = async () => (await bot.use("list_upcoming_payments", { days: 25 })).data;
    const rows = (d: any) => d.payments.map((p: any) => `${p.day} ${p.description}`);
    const all = await upcoming();
    // A feira do dia 24 foi pulada; o bônus é entrada.
    expect(rows(all)).toEqual(["2026-09-17 Feira", "2026-09-20 Internet", "2026-10-01 Feira", "2026-10-08 Aluguel", "2026-10-08 Feira"]);
    expect(all.total.cents).toBe(-242_000);

    // Paga adiantado e marcada à mão; e outra marcada como feita.
    await prisma.planMatch.create({ data: { transactionId: "t-luz", itemId: "p-deb", day: dayToDate("2026-09-20") } });
    await prisma.planItemException.create({ data: { itemId: "p-sem", day: dayToDate("2026-09-17"), amountCents: -10_000, status: "DONE" } });
    expect(rows(await upcoming())).toEqual(["2026-10-01 Feira", "2026-10-08 Aluguel", "2026-10-08 Feira"]);
  });

  it("get_cash_flow e get_month_plan seguem o planejamento", async () => {
    const flow = (await bot.use("get_cash_flow")).data;
    expect(flow.days).toHaveLength(30);
    expect(flow.balanceToday.cents).toBe(150_000);
    expect(flow.balanceAtMonthEnd.cents).toBe(150_000 + flow.stillPlanned.income.cents + flow.stillPlanned.expense.cents);
    const plan = (await bot.use("get_month_plan", { month: "2026-10" })).data;
    expect(plan.month).toBe("2026-10");
    expect(plan.totals.expense.cents).toBe(plan.items.reduce((s: number, i: any) => s + Math.min(0, i.amount.cents), 0));
  });

  it("um erro inesperado não conta nada ao assistente nem põe dados no registro", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const find = vi.spyOn(prisma, "$extends").mockImplementation(() => ({ categoryGroup: { findMany: () => Promise.reject(new Error("quebrou por dentro")) } }) as never);
    const r = await bot.use("list_categories");
    expect([r.failed, r.text]).toEqual([true, "Erro inesperado no servidor."]);
    expect(String(log.mock.calls[0])).toContain("POST /api/mcp: Error: quebrou por dentro");
    find.mockRestore();
    log.mockRestore();
  });
});
