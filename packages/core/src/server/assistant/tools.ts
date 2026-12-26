/**
 * O que um assistente de IA pode ler. Cada ferramenta usa as mesmas operações das telas, com
 * o banco preso ao dono da chave, e escolhe campo a campo o que sai: o registro original do
 * banco, números de conta e ids da Pluggy ficam de fora.
 *
 * Ferramenta nova precisa de um caso em tests/isolation.test.ts.
 */
import { z } from "zod";
import type { Db } from "../db";
import { OperationError } from "../operation-error";
import { currentMonth, isValidDay, isValidMonth, monthRange, todayDay } from "../../dates";
import { formatCents } from "../../money";
import type { Assistant } from "../auth/assistants";
import { getCashFlow } from "../operations/cash-flow";
import { getMonthPlan, listUpcoming } from "../operations/plan";
import { getSummary } from "../operations/summary";
import { searchTransactions } from "../operations/transactions";
import type { CategoryRef, PlanOccurrenceDto } from "../../client";

interface Tool<S extends z.ZodObject = z.ZodObject> {
  title: string;
  description: string;
  input: S;
  run: (db: Db, input: z.output<S>, assistant: Assistant) => Promise<object>;
}
const tool = <S extends z.ZodObject>(t: Tool<S>) => t as unknown as Tool;

const day = z.string().refine(isValidDay, "Use AAAA-MM-DD.");
const accountId = z.string().optional().describe("Id de uma conta, de get_overview. Sem ele, todas.");

/** Centavos para contas, reais para mostrar. */
const money = (cents: number) => ({ cents, brl: formatCents(cents).replace(/\u00a0/g, " ") });
const moneyOrNull = (cents: number | null) => (cents === null ? null : money(cents));
const totals = (t: { incomeCents: number; expenseCents: number }) => ({ income: money(t.incomeCents), expense: money(t.expenseCents), net: money(t.incomeCents + t.expenseCents) });
const category = (c: CategoryRef | null) => c && { id: c.id, name: c.name, group: c.group.name };

/** Um id errado daria uma lista vazia, que o assistente leria como "não gastou nada". */
async function requireAccount(db: Db, id: string | undefined): Promise<string | null> {
  if (!id) return null;
  if (!(await db.account.count({ where: { id, ignored: false } }))) throw new OperationError("Conta não existe ou está ignorada. Os ids estão em get_overview.");
  return id;
}

const planned = (o: PlanOccurrenceDto) => ({
  day: o.day,
  description: o.description,
  amount: money(o.amountCents),
  category: category(o.category),
  account: o.account?.name ?? null,
  paymentType: o.paymentType,
  status: o.status,
  recurrence: o.recurrence,
  notes: o.notes,
});

const WARN_DAYS = 14;

export const TOOLS: Record<string, Tool> = {
  get_overview: tool({
    title: "Visão geral",
    description: "Ponto de partida: data de hoje, contas com id e saldo, totais do mês até agora, quantos lançamentos estão sem categoria e quando os extratos foram sincronizados.",
    input: z.object({}),
    async run(db, _input, { expiresAt }) {
      const today = todayDay();
      const month = currentMonth();
      const [accounts, connections, summary, uncategorized] = await Promise.all([
        db.account.findMany({ where: { ignored: false }, orderBy: { name: "asc" }, select: { id: true, name: true, bankName: true, balanceCents: true } }),
        db.connection.findMany({ orderBy: { nickname: "asc" }, select: { nickname: true, lastSyncAt: true, lastError: true } }),
        getSummary(db, { ...monthRange(month), accountId: null }),
        db.transaction.count({ where: { categoryId: null, isTransfer: false, account: { ignored: false } } }),
      ]);
      const keyDays = Math.ceil((+expiresAt - Date.now()) / 86_400_000);
      const known = accounts.every((a) => a.balanceCents !== null);
      return {
        today,
        accounts: accounts.map((a) => ({ id: a.id, name: a.name, bank: a.bankName, balance: moneyOrNull(a.balanceCents) })),
        totalBalance: known ? money(accounts.reduce((sum, a) => sum + a.balanceCents!, 0)) : null,
        monthToDate: { month, ...totals(summary.totals) },
        uncategorizedTransactions: uncategorized,
        connections: connections.map((c) => ({ name: c.nickname, lastSync: c.lastSyncAt?.toISOString() ?? null, lastSyncFailed: Boolean(c.lastError) })),
        ...(keyDays <= WARN_DAYS ? { warning: `A chave deste assistente vence em ${keyDays} dia(s). Avise a pessoa: outra se cria em Configurações › Assistentes de IA.` } : {}),
      };
    },
  }),

  search_transactions: tool({
    title: "Buscar transações",
    description:
      "Lançamentos realizados, do mais novo para o mais antigo, 100 por página. Valor negativo é saída. Os totais cobrem a busca inteira, não só a página, e deixam de fora as transferências entre contas próprias. Para somar gastos por categoria, prefira get_spending_summary.",
    input: z.object({
      from: day.optional().describe("Primeiro dia, AAAA-MM-DD."),
      to: day.optional().describe("Último dia, inclusive, AAAA-MM-DD."),
      accountId,
      categoryId: z.string().optional().describe('Id de list_categories, ou "none" para os sem categoria.'),
      text: z.string().max(200).optional().describe("Trecho da descrição, da contraparte ou das notas."),
      transfers: z.enum(["include", "exclude", "only"]).default("include").describe("Transferências entre contas próprias."),
      page: z.number().int().min(1).max(10_000).default(1),
    }),
    async run(db, i) {
      const account = await requireAccount(db, i.accountId);
      if (i.categoryId && i.categoryId !== "none" && !(await db.category.count({ where: { id: i.categoryId } }))) {
        throw new OperationError("Categoria não existe. Os ids estão em list_categories.");
      }
      const r = await searchTransactions(
        db,
        { from: i.from ?? null, to: i.to ?? null, accountIds: account ? [account] : [], categoryId: i.categoryId ?? null, q: i.text?.trim() || null, transfers: i.transfers },
        i.page,
      );
      return {
        page: r.page,
        pages: r.pages,
        count: r.count,
        totals: totals(r),
        transactions: r.rows.map((t) => ({
          id: t.id,
          day: t.day,
          amount: money(t.amountCents),
          description: t.description,
          counterparty: t.counterparty,
          notes: t.notes,
          category: category(t.category),
          account: t.account.name,
          isTransfer: t.isTransfer,
        })),
      };
    },
  }),

  get_spending_summary: tool({
    title: "Resumo de gastos",
    description:
      "Entradas e saídas de um período, por grupo, categoria e conta: os mesmos números da Visão geral do CA Planner. Transferências entre contas próprias ficam fora dos totais.",
    input: z.object({ from: day.describe("Primeiro dia, AAAA-MM-DD."), to: day.describe("Último dia, inclusive, AAAA-MM-DD."), accountId }),
    async run(db, i) {
      const r = await getSummary(db, { from: i.from, to: i.to, accountId: await requireAccount(db, i.accountId) });
      const bucket = (b: { id: string | null; name: string; incomeCents: number; expenseCents: number; count: number }) => ({ id: b.id, name: b.name, count: b.count, ...totals(b) });
      return {
        from: i.from,
        to: i.to,
        totals: totals(r.totals),
        transfersMoved: money(r.totals.transferCents),
        uncategorizedCount: r.totals.uncategorized,
        groups: r.groups.map((g) => ({ ...bucket(g), categories: g.categories.map(bucket) })),
        accounts: r.accounts.map(bucket),
      };
    },
  }),

  get_month_plan: tool({
    title: "Planejamento do mês",
    description: "O que está previsto num mês, com totais. É previsão: para o que aconteceu de verdade, use get_spending_summary.",
    input: z.object({ month: z.string().refine(isValidMonth, "Use AAAA-MM.").optional().describe("AAAA-MM. Sem ele, o mês corrente.") }),
    async run(db, i) {
      const r = await getMonthPlan(db, i.month ?? currentMonth());
      return { month: r.month, totals: totals(r.totals), items: r.occurrences.map(planned) };
    },
  }),

  get_cash_flow: tool({
    title: "Fluxo de caixa",
    description: "Saldo no fim de cada dia do mês corrente: real até hoje e previsto pelo planejamento até o fim do mês, com o menor saldo do período.",
    input: z.object({ accountId }),
    async run(db, i) {
      const r = await getCashFlow(db, await requireAccount(db, i.accountId));
      if (!r.summary) return { month: r.month, today: r.today, available: false, reason: r.reason };
      const s = r.summary;
      return {
        month: r.month,
        today: r.today,
        available: true,
        account: r.scope.accountName,
        balanceToday: money(s.todayCents),
        balanceAtMonthEnd: money(s.endCents),
        lowest: { day: s.lowestDay, balance: money(s.lowestCents) },
        stillPlanned: { income: money(s.plannedIncomeCents), expense: money(s.plannedExpenseCents) },
        plannedWithoutAccount: { count: s.unassignedPlan.count, total: money(s.unassignedPlan.cents) },
        days: r.days.map((d) => ({
          day: d.day,
          balance: money(d.balanceCents),
          movement: money(d.movementCents),
          projected: d.projected,
          // Os lançamentos já feitos estão em search_transactions.
          ...(d.projected ? { planned: d.entries.map((e) => ({ description: e.description, account: e.accountName, amount: money(e.amountCents) })) } : {}),
        })),
      };
    },
  }),

  list_categories: tool({
    title: "Categorias",
    description: "Os grupos e as categorias da pessoa, com os ids que search_transactions aceita.",
    input: z.object({}),
    async run(db) {
      const order = [{ sortOrder: "asc" as const }, { name: "asc" as const }];
      const groups = await db.categoryGroup.findMany({ orderBy: order, select: { name: true, categories: { orderBy: order, select: { id: true, name: true } } } });
      return { groups };
    },
  }),

  list_upcoming_payments: tool({
    title: "Próximos pagamentos",
    description:
      "Saídas previstas de hoje em diante que ainda não foram pagas, inclusive as do mês seguinte. Não entram as marcadas como feitas nem as que já têm um lançamento correspondente.",
    input: z.object({ days: z.number().int().min(1).max(60).default(7).describe("Quantos dias à frente, além de hoje.") }),
    async run(db, i) {
      const r = await listUpcoming(db, i.days);
      const payments = r.occurrences.filter((o) => o.amountCents < 0);
      return { from: r.from, to: r.to, total: money(payments.reduce((sum, o) => sum + o.amountCents, 0)), payments: payments.map(planned) };
    },
  }),
};
