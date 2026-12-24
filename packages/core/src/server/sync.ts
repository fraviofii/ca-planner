import type { Db } from "./db";
import { toCents } from "../money";
import { dayToDate } from "../dates";
import { ConsentExpiredError, PluggyClient, PluggyError } from "./pluggy/client";
import { getPluggyCredentials } from "./settings";
import { looksLikeTransfer, normalizeTransaction, type NormalizedTransaction } from "./pluggy/normalize";

export interface SyncResult {
  connectionId: string;
  nickname: string;
  ok: boolean;
  error?: string;
  accounts: number;
  created: number;
  updated: number;
  from: string;
  to: string;
}

/**
 * Grava uma transação normalizada. Se já existe (mesmo externalId), atualiza só o que vem do
 * banco (valor, descrição, status) e preserva categoria, flag de transferência e notas.
 */
export async function upsertTransaction(
  db: Db, accountDbId: string,
  n: NormalizedTransaction,
): Promise<"created" | "updated"> {
  const existing = await db.transaction.findUnique({ where: { userId_externalId: { userId: db.$userId, externalId: n.externalId } }, select: { id: true } });
  const fromBank = {
    date: dayToDate(n.day),
    amountCents: n.amountCents,
    description: n.description,
    counterparty: n.counterparty,
    providerCategory: n.providerCategory,
    providerType: n.providerType,
    status: n.status,
    raw: n.raw,
  };
  if (existing) {
    await db.transaction.update({ where: { id: existing.id }, data: { ...fromBank, accountId: accountDbId } });
    return "updated";
  }
  await db.transaction.create({
    data: {
      userId: db.$userId,
      externalId: n.externalId,
      accountId: accountDbId,
      ...fromBank,
      isTransfer: looksLikeTransfer(n.providerCategory),
    },
  });
  return "created";
}

// No global porque o Next pode carregar este módulo mais de uma vez. Basta enquanto houver
// um servidor só.
const running = ((globalThis as { caPlannerSyncs?: Set<string> }).caPlannerSyncs ??= new Set<string>());

/** Uma sincronização por conexão de cada vez: duas juntas gravariam os mesmos lançamentos. */
export async function syncConnection(db: Db, connectionId: string, from: string, to: string): Promise<SyncResult> {
  const conn = await db.connection.findUniqueOrThrow({ where: { id: connectionId }, select: { nickname: true } });
  if (running.has(connectionId)) {
    return { connectionId, nickname: conn.nickname, ok: false, error: "Esta conexão já está sendo sincronizada.", accounts: 0, created: 0, updated: 0, from, to };
  }
  running.add(connectionId);
  try {
    return await runSync(db, connectionId, from, to);
  } finally {
    running.delete(connectionId);
  }
}

/** Sincroniza uma conexão no período [from, to] (dias AAAA-MM-DD). Só contas BANK. */
async function runSync(db: Db, connectionId: string, from: string, to: string): Promise<SyncResult> {
  const conn = await db.connection.findUniqueOrThrow({ where: { id: connectionId } });
  const result: SyncResult = { connectionId, nickname: conn.nickname, ok: false, accounts: 0, created: 0, updated: 0, from, to };

  const { creds } = await getPluggyCredentials(db);
  if (!creds) {
    result.error = "Credenciais da Pluggy não configuradas. Cadastre clientId e clientSecret em Conexões › Credenciais da Pluggy.";
    return result;
  }
  const client = new PluggyClient(creds);

  try {
    const item = await client.checkHealth(conn.itemId);
    await db.connection.update({
      where: { id: conn.id },
      data: { status: item.status ?? null, lastError: null },
    });

    const accounts = await client.accounts(conn.itemId);
    for (const acc of accounts) {
      const bankName = item.connector?.name ?? null;
      const dbAccount = await db.account.upsert({
        where: { userId_externalId: { userId: db.$userId, externalId: acc.id } },
        update: {
          connectionId: conn.id,
          name: acc.name,
          bankName,
          type: acc.type,
          subtype: acc.subtype ?? null,
          number: acc.number ?? null,
          currency: acc.currencyCode ?? "BRL",
          balanceCents: acc.balance != null ? toCents(acc.balance) : null,
        },
        create: {
          userId: db.$userId,
          externalId: acc.id,
          connectionId: conn.id,
          name: acc.name,
          bankName,
          type: acc.type,
          subtype: acc.subtype ?? null,
          number: acc.number ?? null,
          currency: acc.currencyCode ?? "BRL",
          balanceCents: acc.balance != null ? toCents(acc.balance) : null,
          // Decisão de v1: cartão de crédito fica de fora — a fatura já aparece como
          // débito na conta corrente. Fica registrado, mas ignorado.
          ignored: acc.type !== "BANK",
        },
      });

      if (dbAccount.ignored) continue;
      result.accounts++;

      for await (const t of client.transactions(acc.id, from, to)) {
        const n = normalizeTransaction(t, acc);
        if (!n.day) continue;
        const outcome = await upsertTransaction(db, dbAccount.id, n);
        if (outcome === "created") result.created++;
        else result.updated++;
      }
    }

    await db.connection.update({ where: { id: conn.id }, data: { lastSyncAt: new Date(), lastError: null } });
    result.ok = true;
  } catch (e) {
    const message = e instanceof PluggyError ? e.message : `Erro inesperado: ${(e as Error).message}`;
    result.error = e instanceof ConsentExpiredError ? `Consentimento: ${message}` : message;
    await db.connection.update({
      where: { id: conn.id },
      data: { lastError: result.error, ...(e instanceof ConsentExpiredError ? { status: "LOGIN_ERROR" } : {}) },
    });
  }
  return result;
}
