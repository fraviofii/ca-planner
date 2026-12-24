/** Regras puras: calendário do planejamento, casamento, saldos, normalização e valores. */
import { describe, expect, it, vi } from "vitest";
import { monthRange, shiftMonth, todayDay } from "@test-shared/dates";
import { toCents } from "@test-shared/money";
import { occurrencesBetween, type Recurrence } from "@test-shared/plan";
import { matchPlan } from "@test-shared/plan-match";
import { closingBalances, dailyBalances } from "@test-server/balances";
import { looksLikeTransfer, normalizeTransaction } from "@test-server/pluggy/normalize";
import { parseTransactionFilters } from "@test-server/transaction-filters";
import { decrypt, encrypt } from "@test-server/secrets";

describe("occurrencesBetween", () => {
  const cases: Array<[string, string, Recurrence, string | null, string, string[]]> = [
    ["único no mês", "2026-09-10", "NONE", null, "2026-09", ["2026-09-10"]],
    ["único fora do mês", "2026-09-10", "NONE", null, "2026-10", []],
    ["semanal", "2026-09-03", "WEEKLY", null, "2026-09", ["2026-09-03", "2026-09-10", "2026-09-17", "2026-09-24"]],
    ["semanal mantém a fase", "2026-09-03", "WEEKLY", null, "2026-10", ["2026-10-01", "2026-10-08", "2026-10-15", "2026-10-22", "2026-10-29"]],
    ["quinzenal", "2026-09-05", "BIWEEKLY", null, "2026-10", ["2026-10-03", "2026-10-17", "2026-10-31"]],
    ["mensal", "2026-09-12", "MONTHLY", null, "2027-03", ["2027-03-12"]],
    ["mensal começando dia 1", "2026-09-01", "MONTHLY", null, "2026-12", ["2026-12-01"]],
    ["dia 30 em fevereiro", "2026-09-30", "MONTHLY", null, "2027-02", ["2027-02-28"]],
    ["dia 31 volta em março", "2026-08-31", "MONTHLY", null, "2027-03", ["2027-03-31"]],
    ["dia 31 em mês de 30", "2026-08-31", "MONTHLY", null, "2026-09", ["2026-09-30"]],
    ["fim corta", "2026-09-03", "WEEKLY", "2026-09-17", "2026-09", ["2026-09-03", "2026-09-10", "2026-09-17"]],
    ["fim no passado", "2026-09-03", "WEEKLY", "2026-09-17", "2026-10", []],
    ["antes do início", "2026-09-12", "MONTHLY", null, "2026-08", []],
  ];
  it.each(cases)("%s", (_label, startDay, recurrence, endDay, month, want) => {
    const { from, to } = monthRange(month);
    expect(occurrencesBetween({ startDay, recurrence, endDay }, from, to)).toEqual(want);
  });
});

describe("matchPlan", () => {
  const tx = (id: string, day: string, accountId = "a") => ({ id, day, amountCents: -100, accountId });
  const occ = (itemId: string, day: string, accountId: string | null = null) => ({ itemId, day, amountCents: -100, accountId, description: itemId });

  it("casa com a mais próxima, dentro de 3 dias, uma a uma", () => {
    const m = matchPlan([tx("t1", "2026-09-08"), tx("t2", "2026-09-11"), tx("t3", "2026-09-20")], [occ("i", "2026-09-10")], []);
    expect(m.get("t2")).toMatchObject({ itemId: "i", source: "auto", dayDiff: 1 });
    expect(m.has("t1")).toBe(false);
    expect(m.has("t3")).toBe(false);
  });
  it("respeita a conta do item", () => {
    expect(matchPlan([tx("t", "2026-09-10", "b")], [occ("i", "2026-09-10", "a")], []).size).toBe(0);
  });
  it("marcação manual vence, inclusive o 'fora do plano'", () => {
    const m = matchPlan([tx("t1", "2026-09-10"), tx("t2", "2026-09-10")], [occ("i", "2026-09-10")], [{ transactionId: "t1", itemId: null, day: null }]);
    expect(m.get("t1")).toBeNull();
    expect(m.get("t2")).toMatchObject({ source: "auto" });
  });
});

it("saldos andam para trás a partir do saldo atual", () => {
  const mov = [{ day: "2026-09-12", cents: -50 }, { day: "2026-09-10", cents: 200 }];
  expect(closingBalances(1000, mov)).toEqual({ "2026-09-12": 1000, "2026-09-10": 1050 });
  expect(dailyBalances(1000, mov, "2026-09-09", "2026-09-12").map((d) => d.balanceCents)).toEqual([850, 1050, 1050, 1000]);
});

it("cartão tem o sinal invertido; transferência própria é reconhecida", () => {
  const t = { id: "1", date: "2026-09-10T03:00:00Z", amount: 12.34, category: "Same person transfer" };
  expect(normalizeTransaction(t, { type: "BANK" })).toMatchObject({ amountCents: 1234, day: "2026-09-10", description: "SEM DESCRIÇÃO" });
  expect(normalizeTransaction(t, { type: "CREDIT" }).amountCents).toBe(-1234);
  expect(looksLikeTransfer(t.category)).toBe(true);
  expect(looksLikeTransfer("Food")).toBe(false);
});

it("valores, meses e filtros", () => {
  expect([toCents("-12,34"), toCents(0.1 + 0.2), toCents("x")]).toEqual([-1234, 30, 0]);
  expect([shiftMonth("2026-01", -1), shiftMonth("2026-12", 1)]).toEqual(["2025-12", "2027-01"]);
  expect(parseTransactionFilters(new URLSearchParams("from=ontem"))).toBeNull();
  expect(parseTransactionFilters(new URLSearchParams("accountId=a&accountId=a&accountId=b&transfers=x"))).toMatchObject({ accountIds: ["a", "b"], transfers: "include" });
});

it("hoje é o dia local, não o de UTC", () => {
  vi.setSystemTime(new Date("2026-09-30T23:30:00-03:00"));
  expect(todayDay()).toBe("2026-09-30");
});

it("segredos: ida e volta, e nunca em claro", () => {
  const stored = encrypt("segredo");
  expect(stored).toMatch(/^enc:v1:/);
  expect(stored).not.toContain("segredo");
  expect(decrypt(stored)).toBe("segredo");
});

it("csv: texto de fora nunca vira fórmula; o valor negativo continua número", async () => {
  const { buildCsv } = await import("@test-server/export/csv");
  const row = { day: "2026-09-10", accountName: "Conta", bankName: null, description: '=HYPERLINK("https://x";"oi")', counterparty: "@SUM(A1)", groupName: null, categoryName: "+1", amountCents: -1234, isTransfer: false, status: null, notes: "-1\r=2" };
  const line = buildCsv({ rows: [row] } as never).toString("utf8").split("\r\n")[1];
  expect(line).toBe(`10/09/2026;Conta;;"'=HYPERLINK(""https://x"";""oi"")";'@SUM(A1);;'+1;-12,34;não;;'-1 =2`);
});
