/** Peças do planejamento que dependem do banco (não cabem em plan.ts, que é isomórfico). */

import type { Db } from "./db";
import { OperationError } from "./operation-error";
import { currentMonth, dateToDay, dayToDate, isValidDay } from "../dates";
import type { PlanOccurrenceDto } from "../client";
import { hasOccurrenceOn, occurrencesBetween, type PaymentType, type PlanRule, type PlanStatus, type Recurrence } from "../plan";

/** Recusa categoria ou conta que não existam. */
export async function checkRefs(db: Db, categoryId: string | null, accountId: string | null): Promise<void> {
  if (categoryId && !(await db.category.findUnique({ where: { id: categoryId } }))) throw new OperationError("Categoria não existe.", 404);
  if (accountId && !(await db.account.findUnique({ where: { id: accountId } }))) throw new OperationError("Conta não existe.", 404);
}

/** O que o GET precisa saber de uma categoria para montar a ocorrência. */
type CategoryShape = { id: string; name: string; group: { id: string; name: string; sortOrder: number } };

/** Campos que tanto a regra quanto a exceção carregam. */
export interface PlanValues {
  description: string | null;
  amountCents: number | null;
  categoryId: string | null;
  category: CategoryShape | null;
  accountId: string | null;
  account: { id: string; name: string } | null;
  paymentType: string | null;
  status: string;
  notes: string | null;
}

export type PlanItemShape = PlanValues & { id: string; description: string; amountCents: number };

export const planIncludes = {
  category: { select: { id: true, name: true, group: { select: { id: true, name: true, sortOrder: true } } } },
  account: { select: { id: true, name: true } },
} as const;

export function ruleOf(item: { startDay: Date; recurrence: string; endDay: Date | null }): PlanRule {
  return { startDay: dateToDay(item.startDay), recurrence: item.recurrence as Recurrence, endDay: item.endDay ? dateToDay(item.endDay) : null };
}

/**
 * Monta a ocorrência de um dia: ou valem os campos da exceção — que guarda a ocorrência
 * inteira, nunca um remendo — ou valem os da regra.
 */
export function toOccurrence(item: PlanItemShape, ex: PlanValues | null, day: string, rule: PlanRule): PlanOccurrenceDto {
  const src = ex ?? item;
  return {
    itemId: item.id,
    day,
    description: src.description ?? item.description,
    amountCents: src.amountCents ?? item.amountCents,
    categoryId: src.categoryId,
    category: src.category ? { id: src.category.id, name: src.category.name, group: { id: src.category.group.id, name: src.category.group.name } } : null,
    accountId: src.accountId,
    account: src.account,
    paymentType: (src.paymentType as PaymentType | null) ?? null,
    status: src.status as PlanStatus,
    notes: src.notes,
    recurrence: rule.recurrence,
    seriesStartDay: rule.startDay,
    seriesEndDay: rule.endDay,
    overridden: Boolean(ex) && overridesValues(item, ex as PlanValues),
  };
}

/**
 * A exceção mudou algum valor, ou só o estado? Marcar uma ocorrência como paga grava
 * uma exceção igualzinha à regra — e essa não é uma ocorrência "alterada".
 */
function overridesValues(item: PlanItemShape, ex: PlanValues): boolean {
  return (
    (ex.description ?? item.description) !== item.description ||
    (ex.amountCents ?? item.amountCents) !== item.amountCents ||
    ex.categoryId !== item.categoryId ||
    ex.accountId !== item.accountId ||
    ex.paymentType !== item.paymentType ||
    ex.notes !== item.notes
  );
}

/** Todas as ocorrências previstas entre `from` e `to` (inclusive), com as exceções aplicadas. */
export async function occurrencesIn(db: Db, from: string, to: string): Promise<Array<{ occurrence: PlanOccurrenceDto; groupOrder: number }>> {
  const items = await db.planItem.findMany({
    where: { startDay: { lte: dayToDate(to) }, OR: [{ endDay: null }, { endDay: { gte: dayToDate(from) } }] },
    include: { ...planIncludes, exceptions: { where: { day: { gte: dayToDate(from), lte: dayToDate(to) } }, include: planIncludes } },
  });

  const out = [];
  for (const item of items) {
    const rule = ruleOf(item);
    const byDay = new Map(item.exceptions.map((e) => [dateToDay(e.day), e]));
    for (const day of occurrencesBetween(rule, from, to)) {
      const ex = byDay.get(day) ?? null;
      if (!ex?.skipped) out.push({ occurrence: toOccurrence(item, ex, day, rule), groupOrder: groupSortOrder(item, ex) });
    }
  }
  return out;
}

/** Carrega o item e confere que o dia pedido é mesmo uma ocorrência dele, no mês corrente. */
export async function loadOccurrence(db: Db, id: string, day: unknown) {
  if (!isValidDay(day)) throw new OperationError("Dia deve ser AAAA-MM-DD.");
  if (day.slice(0, 7) !== currentMonth()) throw new OperationError("Só é possível alterar o planejamento do mês corrente.");

  const item = await db.planItem.findUnique({ where: { id } });
  if (!item) throw new OperationError("Item de planejamento não encontrado.", 404);

  const rule = ruleOf(item);
  if (!hasOccurrenceOn(rule, day)) throw new OperationError("Esse dia não é uma ocorrência deste item.");

  return { item, rule, day };
}

/** Ordem do grupo da categoria efetiva — usada só para ordenar a quebra por categoria. */
function groupSortOrder(item: PlanItemShape, ex: PlanValues | null): number {
  return (ex ?? item).category?.group.sortOrder ?? 9999;
}
