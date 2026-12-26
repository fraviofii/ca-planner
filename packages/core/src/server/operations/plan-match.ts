import type { Db } from "../db";
import { OperationError } from "../operation-error";
import { dayToDate, isValidDay } from "../../dates";
import { hasOccurrenceOn } from "../../plan";
import { ruleOf } from "../plan-server";

export interface PlanMatchInput {
  transactionId?: string;
  itemId?: string | null; // null = "não estava no plano"
  day?: string | null;
}

/**
 * Marca à mão que uma transação cumpriu (ou não) um item previsto. A marcação vence o
 * palpite automático; uma ocorrência só pode estar casada com uma transação, então marcar
 * rouba o vínculo de quem o tinha.
 */
export async function setPlanMatch(db: Db, body: PlanMatchInput) {
  if (!body.transactionId) throw new OperationError("transactionId obrigatório.");

  const transaction = await db.transaction.findUnique({ where: { id: body.transactionId }, select: { id: true } });
  if (!transaction) throw new OperationError("Transação não encontrada.", 404);

  // Sem item: o usuário está dizendo que esta transação não estava no plano.
  if (!body.itemId) {
    const match = await db.planMatch.upsert({
      where: { transactionId: transaction.id },
      create: { transactionId: transaction.id, itemId: null, day: null },
      update: { itemId: null, day: null },
    });
    return match;
  }

  if (!isValidDay(body.day)) throw new OperationError("Dia da ocorrência deve ser AAAA-MM-DD.");
  const item = await db.planItem.findUnique({ where: { id: body.itemId } });
  if (!item) throw new OperationError("Item de planejamento não encontrado.", 404);
  if (!hasOccurrenceOn(ruleOf(item), body.day)) throw new OperationError("Esse dia não é uma ocorrência deste item.");

  const [, match] = await db.$transaction([
    // uma ocorrência serve a uma transação só
    db.planMatch.deleteMany({ where: { itemId: item.id, day: dayToDate(body.day), NOT: { transactionId: transaction.id } } }),
    db.planMatch.upsert({
      where: { transactionId: transaction.id },
      create: { transactionId: transaction.id, itemId: item.id, day: dayToDate(body.day) },
      update: { itemId: item.id, day: dayToDate(body.day) },
    }),
  ]);
  return match;
}

/** Apaga a marcação e devolve a transação ao palpite. */
export async function clearPlanMatch(db: Db, transactionId: string | null) {
  if (!transactionId) throw new OperationError("transactionId obrigatório.");
  await db.planMatch.deleteMany({ where: { transactionId } });
}
