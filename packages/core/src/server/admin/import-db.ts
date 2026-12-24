/**
 * Traz o banco do app de desktop para a conta de uma pessoa no servidor.
 *
 * `source` já é uma cópia no esquema atual (ver scripts/admin.ts). Tudo ou nada: no fim
 * confere contagens e somas, e qualquer diferença desfaz a importação inteira. Os ids são
 * novos, para a mesma cópia poder ir para a conta de duas pessoas.
 */
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { normalizeEmail } from "../auth/users";
import { LOCAL_USER_ID } from "../owner";
import { prisma } from "../prisma";

export interface ImportReport {
  user: string;
  lines: Array<{ label: string; count: number; sumCents?: number }>;
}

type Client = Pick<PrismaClient, "connection" | "account" | "categoryGroup" | "category" | "transaction" | "planItem" | "planItemException" | "planMatch" | "setting">;

async function measure(db: Client, userId: string): Promise<ImportReport["lines"]> {
  const where = { userId };
  const tx = await db.transaction.aggregate({ where, _count: true, _sum: { amountCents: true } });
  const plan = await db.planItem.aggregate({ where, _count: true, _sum: { amountCents: true } });
  const accounts = await db.account.aggregate({ where, _count: true, _sum: { balanceCents: true } });
  return [
    { label: "Conexões", count: await db.connection.count({ where }) },
    { label: "Contas (soma dos saldos)", count: accounts._count, sumCents: accounts._sum.balanceCents ?? 0 },
    { label: "Transações", count: tx._count, sumCents: tx._sum.amountCents ?? 0 },
    { label: "Transações com categoria", count: await db.transaction.count({ where: { userId, categoryId: { not: null } } }) },
    { label: "Itens do planejamento", count: plan._count, sumCents: plan._sum.amountCents ?? 0 },
    { label: "Alterações de ocorrências", count: await db.planItemException.count({ where: { item: where } }) },
    { label: "Vínculos com o planejamento", count: await db.planMatch.count({ where: { transaction: where } }) },
  ];
}

export async function importDatabase(source: string, emailInput: string): Promise<ImportReport> {
  const email = normalizeEmail(emailInput);
  const user = email && (await prisma.user.findUnique({ where: { email } }));
  if (!user) throw new Error(`Não há usuário com o e-mail ${emailInput}. Convide a pessoa antes.`);
  const userId = user.id;

  const old = new PrismaClient({ datasourceUrl: `file:${source}` });
  try {
    if (await old.user.count({ where: { id: { not: LOCAL_USER_ID } } })) throw new Error("Este banco é de um servidor, não do app de desktop. Para um servidor, use restore.");
    const expected = await measure(old, LOCAL_USER_ID);
    if (expected.every((l) => l.count === 0)) throw new Error("O banco não tem dados para importar.");

    const ids = new Map<string, string>();
    const fresh = (id: string) => {
      const created = randomUUID();
      ids.set(id, created);
      return created;
    };
    const moved = (id: string | null) => {
      if (id === null) return null;
      const target = ids.get(id);
      if (!target) throw new Error(`Referência quebrada no banco de origem (${id}).`);
      return target;
    };

    await prisma.$transaction(
      async (tx) => {
        const where = { userId };
        const existing = (await tx.connection.count({ where })) + (await tx.account.count({ where })) + (await tx.transaction.count({ where })) + (await tx.planItem.count({ where }));
        if (existing) throw new Error(`A conta de ${email} já tem dados bancários ou planejamento. A importação só vale para uma conta vazia.`);

        const connections = await old.connection.findMany();
        await tx.connection.createMany({ data: connections.map((r) => ({ ...r, id: fresh(r.id), userId })) });
        const accounts = await old.account.findMany();
        await tx.account.createMany({ data: accounts.map((r) => ({ ...r, id: fresh(r.id), userId, connectionId: moved(r.connectionId) })) });

        // As categorias iniciais já estão lá: as de mesmo nome são aproveitadas, o resto entra.
        const groupByName = new Map((await tx.categoryGroup.findMany({ where })).map((g) => [g.name, g.id]));
        for (const g of await old.categoryGroup.findMany()) {
          const same = groupByName.get(g.name);
          if (same) ids.set(g.id, same);
          else await tx.categoryGroup.create({ data: { ...g, id: fresh(g.id), userId } });
        }
        const key = (groupId: string, name: string) => `${groupId}\n${name}`;
        const categoryByName = new Map((await tx.category.findMany({ where })).map((c) => [key(c.groupId, c.name), c.id]));
        for (const c of await old.category.findMany()) {
          const groupId = moved(c.groupId)!;
          const same = categoryByName.get(key(groupId, c.name));
          if (same) ids.set(c.id, same);
          else await tx.category.create({ data: { ...c, id: fresh(c.id), userId, groupId } });
        }

        // Em partes: o histórico inteiro traz também o JSON original de cada lançamento.
        const PAGE = 1000;
        for (let cursor: string | undefined; ; ) {
          const page = await old.transaction.findMany({ orderBy: { id: "asc" }, take: PAGE, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
          if (!page.length) break;
          cursor = page.at(-1)!.id;
          await tx.transaction.createMany({
            data: page.map((r) => ({ ...r, id: fresh(r.id), userId, accountId: moved(r.accountId)!, categoryId: moved(r.categoryId) })),
          });
        }

        const items = await old.planItem.findMany();
        await tx.planItem.createMany({ data: items.map((r) => ({ ...r, id: fresh(r.id), userId, accountId: moved(r.accountId), categoryId: moved(r.categoryId) })) });
        const exceptions = await old.planItemException.findMany();
        await tx.planItemException.createMany({
          data: exceptions.map((r) => ({ ...r, id: randomUUID(), itemId: moved(r.itemId)!, accountId: moved(r.accountId), categoryId: moved(r.categoryId) })),
        });
        const matches = await old.planMatch.findMany();
        await tx.planMatch.createMany({ data: matches.map((r) => ({ ...r, id: randomUUID(), transactionId: moved(r.transactionId)!, itemId: moved(r.itemId) })) });

        const actual = await measure(tx as unknown as Client, userId);
        const wrong = expected.filter((l, i) => l.count !== actual[i]!.count || l.sumCents !== actual[i]!.sumCents);
        if (wrong.length) throw new Error(`A conferência não bateu em: ${wrong.map((l) => l.label).join(", ")}. Nada foi importado.`);
      },
      { maxWait: 30_000, timeout: 300_000 },
    );
    return { user: `${user.name} <${email}>`, lines: expected };
  } finally {
    await old.$disconnect();
  }
}
