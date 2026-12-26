/** Todas as rotas da API contra um banco de verdade. As leituras ficam em snapshot. */
import { beforeEach, describe, expect, it } from "vitest";
import * as accounts from "@test-api/accounts/route";
import * as account from "@test-api/accounts/[id]/route";
import * as cashflow from "@test-api/cashflow/route";
import * as categories from "@test-api/categories/route";
import * as category from "@test-api/categories/[id]/route";
import * as groups from "@test-api/category-groups/route";
import * as group from "@test-api/category-groups/[id]/route";
import * as connections from "@test-api/connections/route";
import * as connection from "@test-api/connections/[id]/route";
import * as plan from "@test-api/plan/route";
import * as planItem from "@test-api/plan/[id]/route";
import * as planStatus from "@test-api/plan/[id]/status/route";
import * as planMatch from "@test-api/plan-match/route";
import * as summary from "@test-api/summary/route";
import * as transactions from "@test-api/transactions/route";
import * as transaction from "@test-api/transactions/[id]/route";
import * as bulk from "@test-api/transactions/bulk/route";
import * as exportRoute from "@test-api/transactions/export/route";
import { prisma } from "@test-server/prisma";
import { call, raw, seed } from "./helpers";

beforeEach(() => seed());

describe("leituras", () => {
  it.each([
    ["contas", accounts.GET, "/api/accounts"],
    ["categorias", categories.GET, "/api/categories"],
    ["conexões", connections.GET, "/api/connections"],
    ["transações", transactions.GET, "/api/transactions?from=2026-09-01&to=2026-09-30"],
    ["transações sem categoria e sem transferências", transactions.GET, "/api/transactions?categoryId=none&transfers=exclude&q=luz"],
    ["resumo", summary.GET, "/api/summary?from=2026-09-01&to=2026-09-30"],
    ["resumo de uma conta", summary.GET, "/api/summary?accountId=pp"],
    ["planejamento", plan.GET, "/api/plan?month=2026-09"],
    ["planejamento de outro mês", plan.GET, "/api/plan?month=2026-10"],
    ["fluxo de caixa", cashflow.GET, "/api/cashflow"],
    ["fluxo de caixa de uma conta", cashflow.GET, "/api/cashflow?accountId=cc"],
  ])("%s", async (_label, handler, url) => {
    const r = await call(handler, url);
    expect(r.status).toBe(200);
    expect(r.body).toMatchSnapshot();
  });

  it("recusa parâmetros inválidos", async () => {
    expect((await call(transactions.GET, "/api/transactions?from=x")).status).toBe(400);
    expect((await call(summary.GET, "/api/summary?to=x")).status).toBe(400);
    expect((await call(plan.GET, "/api/plan?month=x")).status).toBe(400);
    expect((await call(cashflow.GET, "/api/cashflow?accountId=nada")).status).toBe(404);
  });
});

describe("contas, categorias e conexões", () => {
  it("altera a conta", async () => {
    const r = await call(account.PATCH, "/", { method: "PATCH", body: { name: " Nova ", ignored: true }, params: { id: "cc" } });
    expect(r.body).toMatchObject({ name: "Nova", ignored: true });
    expect((await call(account.PATCH, "/", { method: "PATCH", body: { name: "x" }, params: { id: "nada" } })).status).toBe(404);
  });

  it("cria, renomeia, move e apaga categorias; a transação volta para sem categoria", async () => {
    expect((await call(groups.POST, "/", { method: "POST", body: { name: "Moradia" } })).status).toBe(409);
    const g = (await call(groups.POST, "/", { method: "POST", body: { name: "Lazer" } })).body;
    expect(g.sortOrder).toBe(2);
    expect((await call(group.PATCH, "/", { method: "PATCH", body: { name: "Diversão" }, params: { id: g.id } })).body.name).toBe("Diversão");
    expect((await call(categories.POST, "/", { method: "POST", body: { name: "Energia", groupId: "g1" } })).status).toBe(409);
    expect((await call(categories.POST, "/", { method: "POST", body: { name: "Gás", groupId: "g1" } })).body.sortOrder).toBe(2);
    expect((await call(category.PATCH, "/", { method: "PATCH", body: { groupId: g.id }, params: { id: "aluguel" } })).body.groupId).toBe(g.id);
    expect((await call(category.DELETE, "/", { method: "DELETE", params: { id: "salario" } })).status).toBe(200);
    expect((await call(group.DELETE, "/", { method: "DELETE", params: { id: g.id } })).status).toBe(200);
    for (const id of ["t-alu", "t-sal"]) expect((await prisma.transaction.findUniqueOrThrow({ where: { id } })).categoryId).toBeNull();
    expect((await call(group.DELETE, "/", { method: "DELETE", params: { id: g.id } })).status).toBe(404);
  });

  it("apagar a conexão preserva contas e transações", async () => {
    expect((await call(connections.POST, "/", { method: "POST", body: { itemId: "item-1", nickname: "x" } })).status).toBe(409);
    expect((await call(connections.POST, "/", { method: "POST", body: { itemId: "item-2", nickname: "Itaú" } })).status).toBe(201);
    expect((await call(connection.PATCH, "/", { method: "PATCH", body: { nickname: "Outro" }, params: { id: "con1" } })).body.nickname).toBe("Outro");
    expect((await call(connection.DELETE, "/", { method: "DELETE", params: { id: "con1" } })).status).toBe(200);
    expect((await prisma.account.findUniqueOrThrow({ where: { id: "cc" } })).connectionId).toBeNull();
    expect(await prisma.transaction.count()).toBe(7);
  });
});

describe("transações", () => {
  it("edita só o que é do usuário", async () => {
    const r = await call(transaction.PATCH, "/", { method: "PATCH", body: { categoryId: "energia", isTransfer: true, notes: "ok", amountCents: 1 }, params: { id: "t-luz" } });
    expect(r.body).toMatchObject({ categoryId: "energia", isTransfer: true, notes: "ok", amountCents: -15_050 });
    expect((await call(transaction.PATCH, "/", { method: "PATCH", body: { categoryId: "nada" }, params: { id: "t-luz" } })).status).toBe(404);
    expect((await call(transaction.PATCH, "/", { method: "PATCH", body: { notes: "x" }, params: { id: "nada" } })).status).toBe(404);
  });

  it("edita em lote", async () => {
    expect((await call(bulk.POST, "/", { method: "POST", body: { ids: ["t-luz", "t-ago", "nada"], categoryId: "energia" } })).body).toEqual({ updated: 2 });
    expect((await call(bulk.POST, "/", { method: "POST", body: { ids: [] } })).status).toBe(400);
  });

  it("exporta csv, xlsx e pdf", async () => {
    const url = "/api/transactions/export?from=2026-09-01&to=2026-09-30&accountId=cc&format=";
    const csv = await raw(exportRoute.GET, `${url}csv`);
    expect(csv.headers.get("content-disposition")).toContain("transacoes_2026-09-01_2026-09-30.csv");
    const bytes = Buffer.from(await csv.arrayBuffer());
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.toString("utf8")).toMatchSnapshot();
    const head = async (format: string) => Buffer.from(await (await raw(exportRoute.GET, url + format)).arrayBuffer()).subarray(0, 4).toString("latin1");
    expect(await head("xlsx")).toBe("PK\x03\x04");
    expect(await head("pdf")).toBe("%PDF");
    expect((await raw(exportRoute.GET, `${url}doc`)).status).toBe(400);
  });
});

describe("planejamento", () => {
  const body = { description: "Aluguel novo", amountCents: -210_000, categoryId: "aluguel", accountId: "cc" };
  const month = async (m: string) => (await call(plan.GET, `/api/plan?month=${m}`)).body.occurrences.filter((o: any) => o.description.startsWith("Aluguel"));

  it("cria só no mês corrente", async () => {
    const r = await call(plan.POST, "/", { method: "POST", body: { ...body, day: "2026-09-18", paymentType: "DEBIT_AUTO", status: "DONE" } });
    expect(r).toMatchObject({ status: 201, body: { status: "OPEN" } });
    expect((await call(plan.POST, "/", { method: "POST", body: { ...body, day: "2026-10-18" } })).status).toBe(400);
    expect((await call(plan.POST, "/", { method: "POST", body: { ...body, day: "2026-09-18", categoryId: "nada" } })).status).toBe(404);
  });

  it("altera só uma ocorrência", async () => {
    await call(planItem.PATCH, "/", { method: "PATCH", body: { ...body, day: "2026-09-08", scope: "one" }, params: { id: "p-alu" } });
    expect(await month("2026-09")).toMatchObject([{ amountCents: -210_000, overridden: true }]);
    expect(await month("2026-10")).toMatchObject([{ amountCents: -200_000, overridden: false }]);
    const one = await call(planItem.GET, "/api/plan/p-alu?day=2026-09-08", { params: { id: "p-alu" } });
    expect(one.body).toMatchObject({ editable: true, occurrence: { description: "Aluguel novo" } });
  });

  it("altera esta e as futuras sem mexer no passado", async () => {
    expect((await call(planItem.PATCH, "/", { method: "PATCH", body: { ...body, day: "2026-09-08", scope: "future" }, params: { id: "p-alu" } })).status).toBe(201);
    expect((await month("2026-08")).map((o: any) => o.amountCents)).toEqual([-200_000]);
    expect((await month("2026-10")).map((o: any) => o.amountCents)).toEqual([-210_000]);
  });

  it("apaga uma, as futuras ou o item", async () => {
    const del = (id: string, day: string, scope: string) => call(planItem.DELETE, `/api/plan/${id}?day=${day}&scope=${scope}`, { method: "DELETE", params: { id } });
    expect((await del("p-sem", "2026-09-10", "one")).body.removed).toBe("occurrence");
    expect((await del("p-sem", "2026-09-10", "one")).body.removed).toBe("occurrence");
    expect((await del("p-sem", "2026-09-17", "future")).body.removed).toBe("future");
    expect((await del("p-uni", "2026-09-25", "one")).body.removed).toBe("item");
    const days = (await call(plan.GET, "/api/plan?month=2026-09")).body.occurrences.map((o: any) => `${o.itemId} ${o.day}`);
    expect(days).toEqual(["p-sem 2026-09-03", "p-alu 2026-09-08", "p-deb 2026-09-20"]);
  });

  it("o estado é da ocorrência, e débito automático não tem estado", async () => {
    const set = (id: string, day: string, status: string) => call(planStatus.PATCH, "/", { method: "PATCH", body: { day, status }, params: { id } });
    expect((await set("p-alu", "2026-09-08", "DONE")).status).toBe(200);
    expect(await month("2026-09")).toMatchObject([{ status: "DONE", overridden: false }]);
    expect(await month("2026-10")).toMatchObject([{ status: "OPEN" }]);
    expect((await set("p-uni", "2026-09-25", "SCHEDULED")).status).toBe(200);
    expect((await set("p-deb", "2026-09-20", "DONE")).status).toBe(400);
    expect((await set("p-sem", "2026-09-24", "DONE")).status).toBe(400);
  });

  it("marcação manual vence o palpite, passa de uma transação a outra e pode ser desfeita", async () => {
    const planOf = async (id: string) => (await call(transactions.GET, "/api/transactions")).body.transactions.find((t: any) => t.id === id).plan;
    const put = (transactionId: string, itemId: string | null, day?: string) => call(planMatch.PUT, "/", { method: "PUT", body: { transactionId, itemId, day } });
    expect(await planOf("t-alu")).toMatchObject({ itemId: "p-alu", source: "auto", dayDiff: 2 });
    await put("t-luz", "p-alu", "2026-09-08");
    expect(await planOf("t-luz")).toMatchObject({ source: "manual" });
    expect(await planOf("t-alu")).toBeNull();
    await put("t-ago", "p-alu", "2026-09-08");
    expect(await planOf("t-luz")).toBeNull();
    await call(planMatch.DELETE, "/api/plan-match?transactionId=t-ago", { method: "DELETE" });
    expect(await planOf("t-alu")).toMatchObject({ source: "auto" });
    await put("t-alu", null);
    expect(await planOf("t-alu")).toBeNull();
    expect((await put("t-alu", "p-alu", "2026-09-09")).status).toBe(400);
  });
});

/** O texto e o estado de cada recusa são parte do contrato: a interface mostra a mensagem como vem. */
describe("recusas", () => {
  const ok = { description: "x", amountCents: -100 };
  const patchTx = (body: unknown, id = "t-luz") => call(transaction.PATCH, "/", { method: "PATCH", body, params: { id } });
  const bulkTx = (body: unknown) => call(bulk.POST, "/", { method: "POST", body });
  const post = (body: object) => call(plan.POST, "/", { method: "POST", body: { ...ok, day: "2026-09-18", ...body } });
  const patch = (body: object, id = "p-alu") => call(planItem.PATCH, "/", { method: "PATCH", body: { ...ok, day: "2026-09-08", ...body }, params: { id } });
  const status = (body: object, id = "p-alu") => call(planStatus.PATCH, "/", { method: "PATCH", body: { day: "2026-09-08", status: "DONE", ...body }, params: { id } });
  const match = (body: object) => call(planMatch.PUT, "/", { method: "PUT", body });
  const one = (query: string, id = "p-alu") => call(planItem.GET, `/api/plan/${id}${query}`, { params: { id } });
  const del = (query: string, id = "p-alu") => call(planItem.DELETE, `/api/plan/${id}${query}`, { method: "DELETE", params: { id } });

  it.each<[string, () => Promise<{ status: number; body: unknown }>]>([
    ["transações: data", () => call(transactions.GET, "/api/transactions?to=x")],
    ["resumo: data", () => call(summary.GET, "/api/summary?from=x")],
    ["fluxo: conta", () => call(cashflow.GET, "/api/cashflow?accountId=nada")],
    ["transação: categoria inválida", () => patchTx({ categoryId: 1 })],
    ["transação: categoria inexistente", () => patchTx({ categoryId: "nada" })],
    ["transação: isTransfer", () => patchTx({ isTransfer: "sim" })],
    ["transação: vazio", () => patchTx({})],
    ["transação: inexistente", () => patchTx({ notes: "x" }, "nada")],
    ["lote: sem ids", () => bulkTx({ categoryId: null })],
    ["lote: categoria", () => bulkTx({ ids: ["t-luz"], categoryId: "nada" })],
    ["lote: vazio", () => bulkTx({ ids: ["t-luz"] })],
    ["plano: mês", () => call(plan.GET, "/api/plan?month=x")],
    ["criar: dia", () => post({ day: "x" })],
    ["criar: outro mês", () => post({ day: "2026-10-01" })],
    ["criar: descrição", () => post({ description: " " })],
    ["criar: valor", () => post({ amountCents: 1.5 })],
    ["criar: recorrência", () => post({ recurrence: "x" })],
    ["criar: fim sem recorrência", () => post({ endDay: "2026-09-20" })],
    ["criar: fim inválido", () => post({ recurrence: "MONTHLY", endDay: "x" })],
    ["criar: fim antes do início", () => post({ recurrence: "MONTHLY", endDay: "2026-09-01" })],
    ["criar: forma de pagamento", () => post({ paymentType: "x" })],
    ["criar: estado", () => post({ status: "x" })],
    ["criar: categoria", () => post({ categoryId: "nada" })],
    ["criar: conta", () => post({ accountId: "nada" })],
    ["ocorrência: dia", () => one("")],
    ["ocorrência: item", () => one("?day=2026-09-08", "nada")],
    ["ocorrência: não é dela", () => one("?day=2026-09-09")],
    ["ocorrência: pulada", () => one("?day=2026-09-24", "p-sem")],
    ["alterar: dia", () => patch({ day: "x" })],
    ["alterar: outro mês", () => patch({ day: "2026-10-08" })],
    ["alterar: item", () => patch({}, "nada")],
    ["alterar: não é dela", () => patch({ day: "2026-09-09" })],
    ["alterar: descrição", () => patch({ description: "" })],
    ["alterar: valor", () => patch({ amountCents: 0 })],
    ["alterar: categoria", () => patch({ categoryId: "nada" })],
    ["alterar: conta", () => patch({ accountId: "nada" })],
    ["alterar: forma de pagamento", () => patch({ paymentType: "x" })],
    ["alterar: estado", () => patch({ status: "x" })],
    ["alterar: recorrência", () => patch({ scope: "future", recurrence: "x" })],
    ["alterar: fim inválido", () => patch({ scope: "future", endDay: "x" })],
    ["alterar: fim antes do início", () => patch({ scope: "future", endDay: "2026-09-01" })],
    ["estado: inválido", () => status({ status: "x" })],
    ["estado: débito automático", () => status({ day: "2026-09-20" }, "p-deb")],
    ["estado: pulada", () => status({ day: "2026-09-24" }, "p-sem")],
    ["apagar: dia", () => del("")],
    ["apagar: item", () => del("?day=2026-09-08", "nada")],
    ["vínculo: sem transação", () => match({})],
    ["vínculo: transação", () => match({ transactionId: "nada" })],
    ["vínculo: dia", () => match({ transactionId: "t-luz", itemId: "p-alu" })],
    ["vínculo: item", () => match({ transactionId: "t-luz", itemId: "nada", day: "2026-09-08" })],
    ["vínculo: não é dela", () => match({ transactionId: "t-luz", itemId: "p-alu", day: "2026-09-09" })],
    ["desfazer vínculo: sem transação", () => call(planMatch.DELETE, "/api/plan-match", { method: "DELETE" })],
  ])("%s", async (_label, send) => {
    const r = await send();
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r).toMatchSnapshot();
  });
});

/** O que cada gravação devolve, para a troca de lugar das regras não mudar nada sem querer. */
it("respostas das gravações do planejamento", async () => {
  const anyId = (r: { status: number; body: any }) => ({ status: r.status, body: { ...r.body, id: typeof r.body.id } });
  const change = (id: string, body: object) => call(planItem.PATCH, "/", { method: "PATCH", body: { description: "Novo", amountCents: -100, status: "DONE", ...body }, params: { id } });
  expect(anyId(await call(plan.POST, "/", { method: "POST", body: { day: "2026-09-18", description: " Curso ", amountCents: -500, recurrence: "MONTHLY", endDay: "2026-12-18", notes: " a " } }))).toMatchSnapshot("cria");
  expect(anyId(await change("p-sem", { day: "2026-09-10" }))).toMatchSnapshot("só uma");
  expect(anyId(await change("p-uni", { day: "2026-09-25" }))).toMatchSnapshot("sem série");
  expect(anyId(await change("p-sem", { day: "2026-09-03", scope: "future" }))).toMatchSnapshot("série inteira");
  const cut = await change("p-alu", { day: "2026-09-08", scope: "future" });
  expect(anyId(cut)).toMatchSnapshot("esta e as futuras");
  const saved = await prisma.planItemException.findMany({ where: { itemId: cut.body.id }, select: { status: true, skipped: true, description: true } });
  expect(saved).toEqual([{ status: "DONE", skipped: false, description: "Novo" }]);
});
