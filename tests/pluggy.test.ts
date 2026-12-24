/** Credenciais, sincronização e importação, com uma Pluggy de mentira no lugar do fetch. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as config from "@test-api/config/route";
import * as credentials from "@test-api/settings/pluggy/route";
import { withUser } from "@/with-user";
import * as sync from "@test-api/connections/[id]/sync/route";
import * as syncAll from "@test-api/connections/sync-all/route";
import * as importRoute from "@test-api/import/route";
import { prisma } from "@test-server/prisma";
import { call, seed } from "./helpers";

let item: Record<string, unknown>;
let requests: URL[];

const pluggy = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = new URL(String(input));
  requests.push(url);
  if (url.host !== "pluggy.test") throw new Error(`rede proibida nos testes: ${url}`);
  if (url.pathname === "/auth") {
    const { clientSecret } = JSON.parse(String(init?.body));
    return clientSecret === "certo-123456" ? Response.json({ apiKey: "k" }) : Response.json({ message: "não" }, { status: 401 });
  }
  if (url.pathname === "/items/item-1") return Response.json(item);
  if (url.pathname === "/accounts") {
    return Response.json({
      results: [
        { id: "ext-cc", itemId: "item-1", type: "BANK", name: "Conta nova", balance: 1234.56 },
        { id: "ext-card", itemId: "item-1", type: "CREDIT", name: "Cartão", balance: 10 },
      ],
    });
  }
  if (url.pathname === "/v2/transactions") {
    return url.searchParams.get("after")
      ? Response.json({ results: [{ id: "n2", date: "2026-09-14", amount: 5, category: "Same person transfer", description: "Entre contas" }] })
      : Response.json({
          results: [
            { id: "ext-t-alu", date: "2026-09-11", amount: -2000, description: "Aluguel corrigido" },
            { id: "velha", date: "2020-01-01", amount: 1, description: "fora do período" },
          ],
          next: "http://pluggy.test/v2/transactions?after=c2",
        });
  }
  return new Response("?", { status: 404 });
};

beforeEach(async () => {
  await seed();
  requests = [];
  item = { id: "item-1", status: "UPDATED", connector: { name: "Santander" } };
  vi.stubGlobal("fetch", pluggy);
});

const save = (clientSecret = "certo-123456") => call(credentials.PUT, "/", { method: "PUT", body: { clientId: "cliente-1234567", clientSecret } });

describe("credenciais", () => {
  it("só grava o que a Pluggy aceita, cifrado, e nunca devolve o segredo", async () => {
    expect((await save("errado")).status).toBe(502);
    expect(await prisma.setting.count()).toBe(0);
    expect((await save()).status).toBe(200);
    const got = await call(credentials.GET, "/");
    expect(got.body).toEqual({ configured: true, source: "db", clientIdMasked: "clie…4567" });
    expect(JSON.stringify(await prisma.setting.findMany())).not.toContain("certo-123456");
    expect((await call(config.GET, "/")).body).toMatchObject({ pluggyConfigured: true, pluggySource: "db" });
    expect((await call(credentials.DELETE, "/", { method: "DELETE" })).body).toMatchObject({ configured: false, source: "none" });
  });
});

describe("sincronização", () => {
  const run = () => call(sync.POST, "/", { method: "POST", body: { from: "2026-09-01", to: "2026-09-15" }, params: { id: "con1" } });

  it("sem credenciais, explica", async () => {
    expect(await run()).toMatchObject({ status: 502, body: { ok: false, error: expect.stringContaining("não configuradas") } });
  });

  it("atualiza o que vem do banco e preserva o que é do usuário; repetir não duplica", async () => {
    await save();
    expect((await run()).body).toMatchObject({ ok: true, accounts: 1, created: 1, updated: 1 });
    expect(await prisma.transaction.findUniqueOrThrow({ where: { id: "t-alu" } })).toMatchObject({ description: "Aluguel corrigido", categoryId: "aluguel", notes: "linha 1\nlinha 2" });
    expect(await prisma.transaction.findUniqueOrThrow({ where: { userId_externalId: { userId: "local", externalId: "n2" } } })).toMatchObject({ isTransfer: true, amountCents: 500 });
    expect(await prisma.account.findUniqueOrThrow({ where: { id: "cc" } })).toMatchObject({ name: "Conta nova", balanceCents: 123_456 });
    expect((await run()).body).toMatchObject({ created: 0, updated: 2 });
    expect(await prisma.transaction.count({ where: { externalId: "velha" } })).toBe(0);
  });

  it("consentimento vencido vira erro na conexão, sem coletar", async () => {
    await save();
    item.status = "OUTDATED";
    expect((await run()).status).toBe(502);
    expect(await prisma.connection.findUniqueOrThrow({ where: { id: "con1" } })).toMatchObject({ status: "LOGIN_ERROR", lastError: expect.stringContaining("Consentimento") });
    expect(requests.some((u) => u.pathname === "/v2/transactions")).toBe(false);
  });

  it("todas as conexões, e conexão inexistente", async () => {
    await save();
    expect((await call(syncAll.POST, "/", { method: "POST", body: { days: 14 } })).body.results).toMatchObject([{ ok: true, from: "2026-09-01", to: "2026-09-15" }]);
    expect((await call(sync.POST, "/", { method: "POST", body: {}, params: { id: "nada" } })).status).toBe(404);
  });
});

it("importa os JSON da skill e é idempotente", async () => {
  const file = JSON.stringify({
    transacoes: [
      { idTransacao: "j1", dataTransacao: "2026-07-01", tipoOperacao: "D", valor: "10,50", titulo: "Mercado", detalhes: { conta: "Inter", contaId: "ext-inter" } },
      { idTransacao: "j2", dataTransacao: "ruim" },
    ],
  });
  const send = () => {
    const form = new FormData();
    form.append("files", new File([file], "a.json"));
    form.append("files", new File(["{"], "b.json"));
    return call(importRoute.POST, "/", { method: "POST", body: form });
  };
  expect((await send()).body.results).toMatchObject([{ total: 2, created: 1, skipped: 1, accounts: ["Inter"] }, { errors: ["Arquivo não é JSON válido."] }]);
  expect((await send()).body.results[0]).toMatchObject({ created: 0, updated: 1 });
  expect((await prisma.transaction.findUniqueOrThrow({ where: { userId_externalId: { userId: "local", externalId: "j1" } } })).amountCents).toBe(-1050);
});

it("um registro que o banco recusa não leva os dados para a resposta nem para o registro do servidor", async () => {
  const seen: string[] = [];
  const spies = (["log", "error", "warn"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a) => void seen.push(a.join(" "))));
  const route = withUser((db) => db.transaction.create({ data: { userId: "local", externalId: "z", accountId: "cc", date: new Date(), amountCents: 1, description: "SEGREDO", status: 5 as never } }) as never);
  const r = await call(route, "/api/x", { method: "POST" });
  spies.forEach((s) => s.mockRestore());
  expect(r).toEqual({ status: 500, body: { error: "Erro inesperado no servidor." } });
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatch(/^POST \/api\/x: PrismaClientValidationError: .*transaction\.create.*Argument `status`/);
  expect(seen[0]).not.toContain("SEGREDO");
});
