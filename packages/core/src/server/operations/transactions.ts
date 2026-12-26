/** Transações: a lista, com saldos e vínculo com o plano, e o que a pessoa pode alterar nelas. */
import type { Db } from "../db";
import { OperationError } from "../operation-error";
import { addDays, dateToDay, dayToDate, monthRange, todayDay } from "../../dates";
import { transactionWhere, type TransactionFilters } from "../transaction-filters";
import { balanceScope, closingBalances, movementsByDay } from "../balances";
import { WINDOW_DAYS, type MatchedPlan } from "../../plan-match";
import { loadPlanOccurrences, planOptions, resolvePlanMatches } from "../plan-match-server";
import type { PlanOptionDto } from "../../client";

const LIMIT = 1000;

export async function listTransactions(db: Db, filters: TransactionFilters) {
  const where = transactionWhere(filters);

  const [rows, count] = await Promise.all([
    db.transaction.findMany({
      where,
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: LIMIT,
      include: {
        account: { select: { id: true, name: true, bankName: true } },
        category: { select: { id: true, name: true, group: { select: { id: true, name: true } } } },
      },
    }),
    db.transaction.count({ where }),
  ]);

  let incomeCents = 0;
  let expenseCents = 0;
  for (const r of rows) {
    if (r.isTransfer) continue;
    if (r.amountCents >= 0) incomeCents += r.amountCents;
    else expenseCents += r.amountCents;
  }

  // O saldo só faz sentido com escopo definido: uma conta ou todas.
  const scopeAccountId = filters.accountIds.length === 1 ? filters.accountIds[0] : null;

  const [balances, plan] = await Promise.all([dayBalances(db, scopeAccountId, rows), planMatches(db, rows)]);

  return {
    transactions: rows.map((r) => ({ ...r, day: dateToDay(r.date), raw: undefined, plan: plan.byTransaction.get(r.id) ?? null })),
    planOptions: plan.options,
    totals: { incomeCents, expenseCents, netCents: incomeCents + expenseCents, count, shown: rows.length, limit: LIMIT },
    balances,
  };
}

export const PAGE_SIZE = 100;

/** Uma página da busca. Os totais são da busca inteira, sem as transferências. */
export async function searchTransactions(db: Db, filters: TransactionFilters, page: number) {
  const where = transactionWhere(filters);
  const sum = (amountCents: { gte: number } | { lt: number }) =>
    db.transaction.aggregate({ where: { AND: [where, { isTransfer: false, amountCents }] }, _sum: { amountCents: true } }).then((r) => r._sum.amountCents ?? 0);
  const [rows, count, incomeCents, expenseCents] = await Promise.all([
    db.transaction.findMany({
      where,
      orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        account: { select: { name: true } },
        category: { select: { id: true, name: true, group: { select: { id: true, name: true } } } },
      },
    }),
    db.transaction.count({ where }),
    sum({ gte: 0 }),
    sum({ lt: 0 }),
  ]);
  return { rows: rows.map((r) => ({ ...r, day: dateToDay(r.date) })), page, pages: Math.ceil(count / PAGE_SIZE), count, incomeCents, expenseCents };
}

/** Só o que é da pessoa; o resto vem do banco e a próxima sincronização sobrescreveria. */
export interface TransactionChanges {
  categoryId?: string | null;
  isTransfer?: boolean;
  notes?: string | null;
}

export async function updateTransaction(db: Db, id: string, body: TransactionChanges) {
  const data: TransactionChanges = {};

  if ("categoryId" in body) {
    if (body.categoryId !== null && typeof body.categoryId !== "string") throw new OperationError("categoryId inválido.");
    if (body.categoryId) {
      const exists = await db.category.findUnique({ where: { id: body.categoryId } });
      if (!exists) throw new OperationError("Categoria não existe.", 404);
    }
    data.categoryId = body.categoryId;
  }
  if ("isTransfer" in body) {
    if (typeof body.isTransfer !== "boolean") throw new OperationError("isTransfer deve ser booleano.");
    data.isTransfer = body.isTransfer;
  }
  if ("notes" in body) data.notes = body.notes ? String(body.notes) : null;

  if (!Object.keys(data).length) throw new OperationError("Nada para atualizar.");

  try {
    return await db.transaction.update({
      where: { id },
      data,
      include: { category: { select: { id: true, name: true, group: { select: { id: true, name: true } } } } },
    });
  } catch {
    throw new OperationError("Transação não encontrada.", 404);
  }
}

/** A mesma categoria ou marca de transferência em várias de uma vez; ids desconhecidos são ignorados. */
export async function updateTransactions(db: Db, ids: string[], changes: Pick<TransactionChanges, "categoryId" | "isTransfer">) {
  if (!ids.length) throw new OperationError("Informe ids.");

  const data: { categoryId?: string | null; isTransfer?: boolean } = {};
  if ("categoryId" in changes) {
    if (changes.categoryId) {
      const exists = await db.category.findUnique({ where: { id: changes.categoryId } });
      if (!exists) throw new OperationError("Categoria não existe.", 404);
    }
    data.categoryId = changes.categoryId ?? null;
  }
  if (typeof changes.isTransfer === "boolean") data.isTransfer = changes.isTransfer;
  if (!Object.keys(data).length) throw new OperationError("Nada para atualizar.");

  const r = await db.transaction.updateMany({ where: { id: { in: ids } }, data });
  return { updated: r.count };
}

/**
 * Vínculo de cada linha com o planejamento (≈ palpite, ✓ marcação manual) — a mesma
 * resolução do fluxo de caixa, ver plan-match-server.ts.
 *
 * O palpite é um-para-um, então roda sobre *todas* as transações do intervalo, não só
 * as que passaram pelos filtros da tela: senão uma conta filtrada de fora "liberaria" a
 * ocorrência para a vizinha errada e as duas telas discordariam.
 */
async function planMatches(db: Db, rows: Array<{ id: string; date: Date }>): Promise<{ byTransaction: Map<string, MatchedPlan | null>; options: PlanOptionDto[] }> {
  if (!rows.length) return { byTransaction: new Map(), options: [] };

  // rows vem em ordem decrescente. O seletor manual oferece o mês inteiro de cada linha,
  // e o palpite pode cruzar a virada do mês em até WINDOW_DAYS — o intervalo cobre os dois.
  const oldest = dateToDay(rows[rows.length - 1].date);
  const newest = dateToDay(rows[0].date);
  const from = min(monthRange(oldest.slice(0, 7)).from, addDays(oldest, -WINDOW_DAYS));
  const to = max(monthRange(newest.slice(0, 7)).to, addDays(newest, WINDOW_DAYS));
  const occurrences = await loadPlanOccurrences(db, from, to);
  if (!occurrences.length) return { byTransaction: new Map(), options: [] };

  const all = await db.transaction.findMany({
    where: { date: { gte: dayToDate(from), lte: dayToDate(to) } },
    select: { id: true, date: true, amountCents: true, accountId: true },
  });
  const { byTransaction } = await resolvePlanMatches(
    db,
    all.map((t) => ({ id: t.id, day: dateToDay(t.date), amountCents: t.amountCents, accountId: t.accountId })),
    occurrences,
    todayDay(),
  );
  return { byTransaction, options: planOptions(occurrences, byTransaction) };
}

const min = (a: string, b: string) => (a < b ? a : b);
const max = (a: string, b: string) => (a > b ? a : b);

/**
 * Saldo no fim de cada dia contábil mostrado — ver packages/core/src/server/balances.ts para o método.
 * Devolve null quando alguma conta envolvida não tem saldo conhecido.
 */
async function dayBalances(db: Db, accountId: string | null, rows: Array<{ date: Date }>) {
  if (!rows.length) return null;
  const scope = await balanceScope(db, accountId);
  if (!scope) return null;

  // rows vem em ordem decrescente: a última linha é o dia mais antigo da tela.
  const movements = await movementsByDay(db, scope.accountIds, dateToDay(rows[rows.length - 1].date));
  return { byDay: closingBalances(scope.anchorCents, movements), accountCount: scope.accountCount };
}
