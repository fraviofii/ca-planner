import { prisma } from "@test-server/prisma";
import { dayToDate } from "@test-shared/dates";

type Handler = (req: Request, ctx: { params: Promise<any> }) => Promise<Response>;

interface Init {
  method?: string;
  body?: unknown;
  params?: Record<string, string>;
  headers?: Record<string, string>;
}

/** Chama uma rota como o servidor chamaria e devolve estado e corpo. */
export async function call(handler: unknown, url: string, init: Init = {}) {
  const resp = await raw(handler, url, init);
  return { status: resp.status, body: strip(await resp.json()) as any };
}

export function raw(handler: unknown, url: string, { method = "GET", body, params = {}, headers = {} }: Init = {}) {
  const form = body instanceof FormData;
  const req = new Request(`http://localhost${url}`, {
    method,
    body: body === undefined ? undefined : form ? (body as FormData) : JSON.stringify(body),
    headers: body === undefined || form ? { host: "localhost", ...headers } : { host: "localhost", "Content-Type": "application/json", ...headers },
  });
  return (handler as Handler)(req, { params: Promise.resolve(params) });
}

/** Carimbos de hora vêm do relógio de verdade do banco; não interessam à comparação. */
function strip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strip);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).filter(([k]) => k !== "createdAt" && k !== "updatedAt").map(([k, v]) => [k, strip(v)]));
  }
  return value;
}

export async function clear() {
  await prisma.user.deleteMany(); // leva tudo junto (cascade)
}

/** Um mês pequeno com um caso de cada: categoria, transferência, conta ignorada, série e exceção. */
export async function seed(userId = "local") {
  await clear();
  await prisma.user.create({ data: { id: userId, name: userId } });
  await prisma.connection.create({ data: { id: "con1", userId, itemId: "item-1", nickname: "Santander PF", status: "UPDATED" } });
  await prisma.account.createMany({
    data: [
      { id: "cc", userId, externalId: "ext-cc", connectionId: "con1", name: "Conta corrente", bankName: "Santander", balanceCents: 100_000 },
      { id: "pp", userId, externalId: "ext-pp", name: "Poupança", bankName: "Itaú", subtype: "SAVINGS_ACCOUNT", balanceCents: 50_000 },
      { id: "card", userId, externalId: "ext-card", connectionId: "con1", name: "Cartão", type: "CREDIT", ignored: true },
    ],
  });
  await prisma.categoryGroup.createMany({ data: [{ id: "g1", userId, name: "Moradia", sortOrder: 0 }, { id: "g2", userId, name: "Receitas", sortOrder: 1 }] });
  await prisma.category.createMany({
    data: [
      { id: "aluguel", userId, name: "Aluguel", groupId: "g1" },
      { id: "energia", userId, name: "Energia", groupId: "g1", sortOrder: 1 },
      { id: "salario", userId, name: "Salário", groupId: "g2" },
    ],
  });
  const t = (id: string, day: string, amountCents: number, description: string, more = {}) =>
    prisma.transaction.create({ data: { id, userId, externalId: `ext-${id}`, accountId: "cc", date: dayToDate(day), amountCents, description, ...more } });
  await t("t-ago", "2026-08-31", -1_000, "Padaria de agosto");
  await t("t-sal", "2026-09-05", 500_000, "Salário ACME", { categoryId: "salario" });
  await t("t-alu", "2026-09-10", -200_000, "Pix; \"aluguel\"", { categoryId: "aluguel", counterparty: "Imobiliária", notes: "linha 1\nlinha 2" });
  await t("t-luz", "2026-09-12", -15_050, "Conta de luz");
  await t("t-tr1", "2026-09-13", -30_000, "Transferência", { isTransfer: true });
  await t("t-tr2", "2026-09-13", 30_000, "Transferência", { isTransfer: true, accountId: "pp" });
  await t("t-card", "2026-09-14", -9_900, "Compra no cartão", { accountId: "card" });

  await prisma.planItem.createMany({
    data: [
      { id: "p-alu", userId, description: "Aluguel", amountCents: -200_000, startDay: dayToDate("2026-08-08"), recurrence: "MONTHLY", categoryId: "aluguel", accountId: "cc" },
      { id: "p-sem", userId, description: "Feira", amountCents: -10_000, startDay: dayToDate("2026-09-03"), recurrence: "WEEKLY" },
      { id: "p-uni", userId, description: "Bônus", amountCents: 80_000, startDay: dayToDate("2026-09-25"), accountId: "pp" },
      { id: "p-deb", userId, description: "Internet", amountCents: -12_000, startDay: dayToDate("2026-09-20"), paymentType: "DEBIT_AUTO", accountId: "cc" },
    ],
  });
  await prisma.planItemException.create({ data: { itemId: "p-sem", day: dayToDate("2026-09-24"), skipped: true } });
}
