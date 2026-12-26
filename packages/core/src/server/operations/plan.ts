/**
 * Planejamento: as ocorrências de um mês e o que se pode fazer com elas. Alterar só vale no
 * mês corrente; os outros são leitura.
 */
import type { Db, Tx } from "../db";
import { OperationError } from "../operation-error";
import { addDays, currentMonth, dateToDay, dayToDate, isValidDay, isValidMonth, monthRange, shiftMonth, todayDay } from "../../dates";
import { hasOccurrenceOn, isPaymentType, isPlanStatus, isRecurrence, statusLocked, STATUS_LOCKED_NOTE, type PlanStatus, type Recurrence } from "../../plan";
import { occurrenceKey } from "../../plan-match";
import { resolvePlanMatches, toMatchable } from "../plan-match-server";
import { checkRefs, loadOccurrence, occurrencesIn, planIncludes, ruleOf, toOccurrence } from "../plan-server";

/** Só uma ocorrência, ou ela e as seguintes. */
export type PlanScope = "one" | "future";

/**
 * Ocorrências previstas do mês (projetadas das regras, com as exceções aplicadas),
 * mais os totais e as quebras por categoria e por conta.
 */
export async function getMonthPlan(db: Db, month: string) {
  if (!isValidMonth(month)) throw new OperationError("month deve ser AAAA-MM.");
  const { from, to } = monthRange(month);

  const occurrences = (await occurrencesIn(db, from, to)).map((o) => ({ ...o.occurrence, categorySortOrder: o.groupOrder }));
  occurrences.sort((a, b) => a.day.localeCompare(b.day) || a.description.localeCompare(b.description));

  return {
    month,
    editable: month === currentMonth(),
    occurrences: occurrences.map(({ categorySortOrder: _ignored, ...o }) => o),
    ...aggregate(occurrences),
  };
}

/**
 * O previsto de hoje até `days` dias à frente que ainda não aconteceu: fora o que está
 * marcado como feito e o que já tem transação (inclusive paga adiantado).
 */
export async function listUpcoming(db: Db, days: number) {
  const today = todayDay();
  const to = addDays(today, days);
  // O casamento é um-para-um: começa no mês anterior para uma conta atrasada não tomar a
  // transação de outra, e para achar o que foi pago antes da hora.
  const since = `${shiftMonth(today.slice(0, 7), -1)}-01`;
  const [all, transactions] = await Promise.all([
    occurrencesIn(db, since, to),
    db.transaction.findMany({
      where: { date: { gte: dayToDate(since) }, account: { ignored: false } },
      select: { id: true, date: true, amountCents: true, accountId: true },
    }),
  ]);
  const occurrences = all.map((o) => o.occurrence);
  const { doneOccurrences } = await resolvePlanMatches(
    db,
    transactions.map((t) => ({ id: t.id, day: dateToDay(t.date), amountCents: t.amountCents, accountId: t.accountId })),
    occurrences.map(toMatchable),
    today,
  );
  return {
    from: today,
    to,
    occurrences: occurrences
      .filter((o) => o.day >= today && o.status !== "DONE" && !doneOccurrences.has(occurrenceKey(o.itemId, o.day)))
      .sort((a, b) => a.day.localeCompare(b.day) || a.description.localeCompare(b.description)),
  };
}

type Agg = { incomeCents: number; expenseCents: number; count: number };
type Bucket = Agg & { id: string | null; name: string };

function addTo(agg: Agg, cents: number) {
  agg.count++;
  if (cents >= 0) agg.incomeCents += cents;
  else agg.expenseCents += cents;
}

function aggregate(occurrences: Array<{ amountCents: number; category: { id: string; name: string; group: { id: string; name: string } } | null; categorySortOrder: number; account: { id: string; name: string } | null }>) {
  let incomeCents = 0;
  let expenseCents = 0;
  const groups = new Map<string, Bucket & { sortOrder: number; categories: Map<string, Bucket> }>();
  const accounts = new Map<string, Bucket>();

  for (const o of occurrences) {
    if (o.amountCents >= 0) incomeCents += o.amountCents;
    else expenseCents += o.amountCents;

    const gKey = o.category?.group.id ?? "__none";
    const g = groups.get(gKey) ?? {
      id: o.category?.group.id ?? null,
      name: o.category?.group.name ?? "Sem categoria",
      sortOrder: o.categorySortOrder,
      incomeCents: 0,
      expenseCents: 0,
      count: 0,
      categories: new Map<string, Bucket>(),
    };
    groups.set(gKey, g);
    const cKey = o.category?.id ?? "__none";
    const c = g.categories.get(cKey) ?? { id: o.category?.id ?? null, name: o.category?.name ?? "Sem categoria", incomeCents: 0, expenseCents: 0, count: 0 };
    g.categories.set(cKey, c);
    addTo(g, o.amountCents);
    addTo(c, o.amountCents);

    const aKey = o.account?.id ?? "__none";
    const a = accounts.get(aKey) ?? { id: o.account?.id ?? null, name: o.account?.name ?? "Sem conta", incomeCents: 0, expenseCents: 0, count: 0 };
    accounts.set(aKey, a);
    addTo(a, o.amountCents);
  }

  return {
    totals: { incomeCents, expenseCents, netCents: incomeCents + expenseCents, count: occurrences.length },
    groups: [...groups.values()]
      .sort((a, b) => a.expenseCents - b.expenseCents || a.sortOrder - b.sortOrder)
      .map(({ sortOrder: _ignored, ...g }) => ({ ...g, categories: [...g.categories.values()].sort((a, b) => a.expenseCents - b.expenseCents) })),
    accounts: [...accounts.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** Os valores chegam como vieram de fora; as operações abaixo é que os conferem. */
export interface NewPlanItem {
  day?: string;
  description?: string;
  amountCents?: number;
  categoryId?: string | null;
  accountId?: string | null;
  paymentType?: string | null;
  status?: string;
  recurrence?: string;
  endDay?: string | null;
  notes?: string | null;
}

/** Cria um item. Só é possível planejar dentro do mês corrente. */
export async function createPlanItem(db: Db, body: NewPlanItem) {
  if (!isValidDay(body.day)) throw new OperationError("Dia deve ser AAAA-MM-DD.");
  if (body.day.slice(0, 7) !== currentMonth()) throw new OperationError("Só é possível lançar no mês corrente.");

  const description = body.description?.trim();
  if (!description) throw new OperationError("Descrição obrigatória.");

  const amountCents = body.amountCents;
  if (!Number.isInteger(amountCents) || !amountCents) throw new OperationError("Valor obrigatório.");

  const recurrence = body.recurrence ?? "NONE";
  if (!isRecurrence(recurrence)) throw new OperationError("Recorrência inválida.");

  let endDay: string | null = null;
  if (body.endDay) {
    if (recurrence === "NONE") throw new OperationError("Item sem recorrência não tem data-fim.");
    if (!isValidDay(body.endDay)) throw new OperationError("Data-fim deve ser AAAA-MM-DD.");
    if (body.endDay < body.day) throw new OperationError("Data-fim é anterior ao início.");
    endDay = body.endDay;
  }

  const paymentType = body.paymentType ?? null;
  if (paymentType !== null && !isPaymentType(paymentType)) throw new OperationError("Forma de pagamento inválida.");

  const status = body.status ?? "OPEN";
  if (!isPlanStatus(status)) throw new OperationError("Estado inválido.");
  const effectiveStatus = statusLocked(paymentType) ? "OPEN" : status;

  await checkRefs(db, body.categoryId ?? null, body.accountId ?? null);

  return db.planItem.create({
    data: {
      userId: db.$userId,
      description,
      amountCents: amountCents as number,
      startDay: dayToDate(body.day),
      recurrence,
      endDay: endDay ? dayToDate(endDay) : null,
      categoryId: body.categoryId ?? null,
      accountId: body.accountId ?? null,
      paymentType,
      status: effectiveStatus,
      notes: body.notes?.trim() || null,
    },
  });
}

/**
 * Uma ocorrência já com a exceção do dia aplicada. Não exige o mês corrente: quem barra a
 * alteração fora dele são as operações que alteram.
 */
export async function getPlanOccurrence(db: Db, id: string, day: string | null) {
  if (!isValidDay(day)) throw new OperationError("Dia deve ser AAAA-MM-DD.");

  const item = await db.planItem.findUnique({
    where: { id },
    include: { ...planIncludes, exceptions: { where: { day: dayToDate(day) }, include: planIncludes } },
  });
  if (!item) throw new OperationError("Item de planejamento não encontrado.", 404);

  const rule = ruleOf(item);
  const ex = item.exceptions[0] ?? null;
  if (!hasOccurrenceOn(rule, day) || ex?.skipped) throw new OperationError("Esse dia não é uma ocorrência deste item.", 404);

  return { occurrence: toOccurrence(item, ex, day, rule), editable: day.slice(0, 7) === currentMonth() };
}

export interface PlanChanges {
  day?: string;
  description?: string;
  amountCents?: number;
  categoryId?: string | null;
  accountId?: string | null;
  paymentType?: string | null;
  status?: string;
  notes?: string | null;
  recurrence?: string;
  endDay?: string | null;
}

/**
 * Altera uma ocorrência.
 *
 * `scope: "one"` grava uma exceção só para aquele dia; `scope: "future"` fecha a regra
 * na véspera e abre uma nova a partir dali (ou altera a própria regra, quando o dia
 * editado é o começo dela). `split` diz se a série foi cortada em duas.
 */
export async function updatePlanOccurrence(db: Db, id: string, scope: PlanScope, body: PlanChanges) {
  const { item, rule, day } = await loadOccurrence(db, id, body.day);

  const description = body.description?.trim();
  if (!description) throw new OperationError("Descrição obrigatória.");
  const amountCents = body.amountCents;
  if (!Number.isInteger(amountCents) || !amountCents) throw new OperationError("Valor obrigatório.");

  const categoryId = body.categoryId ?? null;
  const accountId = body.accountId ?? null;
  await checkRefs(db, categoryId, accountId);

  const paymentType = body.paymentType ?? null;
  if (paymentType !== null && !isPaymentType(paymentType)) throw new OperationError("Forma de pagamento inválida.");
  const wanted = body.status ?? "OPEN";
  if (!isPlanStatus(wanted)) throw new OperationError("Estado inválido.");
  const status: PlanStatus = statusLocked(paymentType) ? "OPEN" : wanted; // débito automático não tem estado

  const values = { description, amountCents: amountCents as number, categoryId, accountId, paymentType, notes: body.notes?.trim() || null };

  // Exceção: vale só para aquele dia, e guarda a ocorrência inteira.
  if (rule.recurrence !== "NONE" && scope === "one") {
    const ex = await db.planItemException.upsert({
      where: { itemId_day: { itemId: item.id, day: dayToDate(day) } },
      create: { itemId: item.id, day: dayToDate(day), skipped: false, ...values, status },
      update: { skipped: false, ...values, status },
    });
    return { row: ex, split: false };
  }

  // Daqui para baixo mexe na série. A recorrência e o fim podem mudar junto.
  if (body.recurrence !== undefined && !isRecurrence(body.recurrence)) throw new OperationError("Recorrência inválida.");
  const recurrence: Recurrence = body.recurrence === undefined ? rule.recurrence : (body.recurrence as Recurrence);

  let endDay: string | null = "endDay" in body ? body.endDay ?? null : rule.endDay;
  if (endDay !== null) {
    if (!isValidDay(endDay)) throw new OperationError("Data-fim deve ser AAAA-MM-DD.");
    if (endDay < day) throw new OperationError("Data-fim é anterior ao início.");
  }
  if (recurrence === "NONE") endDay = null;

  // Numa série, o estado continua sendo da ocorrência: a regra nasce aberta e o dia
  // editado ganha uma exceção só com o estado escolhido (ver markStatus).
  const ruleStatus = recurrence === "NONE" ? status : "OPEN";

  // O dia editado é o começo da regra (ou o item nem se repete): altera a própria linha.
  if (day === rule.startDay) {
    const updated = await db.$transaction(async (tx) => {
      await tx.planItemException.deleteMany({ where: { itemId: item.id, day: { gte: dayToDate(day) } } });
      const row = await tx.planItem.update({
        where: { id: item.id },
        data: { ...values, status: ruleStatus, recurrence, endDay: endDay ? dayToDate(endDay) : null },
      });
      await markStatus(tx, row.id, day, recurrence, status, values);
      return row;
    });
    return { row: updated, split: false };
  }

  // Corta a série na véspera e começa outra, com os valores novos, a partir deste dia.
  const created = await db.$transaction(async (tx) => {
    await tx.planItemException.deleteMany({ where: { itemId: item.id, day: { gte: dayToDate(day) } } });
    await tx.planItem.update({ where: { id: item.id }, data: { endDay: dayToDate(addDays(day, -1)) } });
    const row = await tx.planItem.create({
      data: { userId: db.$userId, ...values, status: ruleStatus, startDay: dayToDate(day), recurrence, endDay: endDay ? dayToDate(endDay) : null },
    });
    await markStatus(tx, row.id, day, recurrence, status, values);
    return row;
  });
  return { row: created, split: true };
}

/**
 * Guarda o estado de um dia de uma série. A exceção sai com os mesmos valores da regra —
 * o que muda é só o estado —, porque a exceção guarda a ocorrência inteira.
 */
async function markStatus(
  tx: Tx,
  itemId: string,
  day: string,
  recurrence: Recurrence,
  status: PlanStatus,
  values: { description: string; amountCents: number; categoryId: string | null; accountId: string | null; paymentType: string | null; notes: string | null },
) {
  if (recurrence === "NONE" || status === "OPEN") return; // sem série, ou nada a destacar
  await tx.planItemException.create({ data: { itemId, day: dayToDate(day), skipped: false, ...values, status } });
}

/** Tira do plano uma ocorrência, ela e as seguintes, ou o item inteiro; devolve o que saiu. */
export async function removePlanOccurrence(db: Db, id: string, scope: PlanScope, wantedDay: string | null): Promise<"item" | "future" | "occurrence"> {
  const { item, rule, day } = await loadOccurrence(db, id, wantedDay);

  if (rule.recurrence === "NONE" || (scope === "future" && day === rule.startDay)) {
    await db.planItem.delete({ where: { id: item.id } }); // leva junto as exceções (cascade)
    return "item";
  }

  if (scope === "future") {
    await db.$transaction([
      db.planItemException.deleteMany({ where: { itemId: item.id, day: { gte: dayToDate(day) } } }),
      db.planItem.update({ where: { id: item.id }, data: { endDay: dayToDate(addDays(day, -1)) } }),
    ]);
    return "future";
  }

  await db.planItemException.upsert({
    where: { itemId_day: { itemId: item.id, day: dayToDate(day) } },
    create: { itemId: item.id, day: dayToDate(day), skipped: true },
    update: { skipped: true, description: null, amountCents: null, categoryId: null, accountId: null, paymentType: null, status: "OPEN", notes: null },
  });
  return "occurrence";
}

/**
 * Muda só o estado de uma ocorrência. O estado é sempre da ocorrência: numa série ele vira
 * exceção daquele dia, copiando os valores da regra, porque a exceção guarda a ocorrência
 * inteira — e uma exceção só de estado não conta como ocorrência "alterada".
 */
export async function setPlanStatus(db: Db, id: string, body: { day?: string; status?: string }) {
  const { item, rule, day } = await loadOccurrence(db, id, body.day);

  const status = body.status;
  if (!isPlanStatus(status)) throw new OperationError("Estado inválido.");

  if (rule.recurrence === "NONE") {
    if (statusLocked(item.paymentType)) throw new OperationError(STATUS_LOCKED_NOTE);
    const updated = await db.planItem.update({ where: { id: item.id }, data: { status } });
    return { itemId: updated.id, day, status };
  }

  const existing = await db.planItemException.findUnique({ where: { itemId_day: { itemId: item.id, day: dayToDate(day) } } });
  if (existing?.skipped) throw new OperationError("Esse dia não é uma ocorrência deste item.");

  // Vale a forma da ocorrência: a exceção manda quando existe, senão a regra.
  if (statusLocked(existing ? existing.paymentType : item.paymentType)) throw new OperationError(STATUS_LOCKED_NOTE);

  if (existing) {
    await db.planItemException.update({ where: { id: existing.id }, data: { status } });
  } else {
    await db.planItemException.create({
      data: {
        itemId: item.id,
        day: dayToDate(day),
        skipped: false,
        description: item.description,
        amountCents: item.amountCents,
        categoryId: item.categoryId,
        accountId: item.accountId,
        paymentType: item.paymentType,
        notes: item.notes,
        status,
      },
    });
  }
  return { itemId: item.id, day, status };
}
