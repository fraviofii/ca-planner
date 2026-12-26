/**
 * O acesso de assistentes de IA: a chave de cada um e o interruptor geral.
 *
 * A chave abre só /api/mcp, só para leitura e só as finanças de quem a criou. O banco guarda
 * o hash. Trocar a senha, desativar a conta ou restaurar um backup apaga as chaves.
 */
import { prisma } from "../prisma";
import { OperationError } from "../operation-error";
import { hashToken, newToken } from "./tokens";

const DAY = 86_400_000;
const TOUCH_MS = 5 * 60_000; // grava o último uso no máximo a cada 5 minutos
const PREFIX = "caplanner_"; // para a chave ser reconhecível se aparecer onde não devia
const MAX_KEYS = 20;
const ENABLED = "assistants.enabled";

/** Validades que a tela oferece, em dias. */
export const KEY_DAYS = [30, 90, 365];

/** Quem está por trás de uma chave. */
export interface Assistant {
  keyId: string;
  userId: string;
  expiresAt: Date;
}

// ------------------------------------------------------------ interruptor

/** Desligado até alguém ligar. */
export async function assistantsEnabled(): Promise<boolean> {
  return (await prisma.serverSetting.findUnique({ where: { key: ENABLED } }))?.value === "true";
}

/** Desligar suspende todas as chaves; ligar de novo devolve as que ainda valem. */
export async function setAssistantsEnabled(enabled: unknown): Promise<void> {
  if (typeof enabled !== "boolean") throw new OperationError("enabled deve ser booleano.");
  const value = String(enabled);
  await prisma.serverSetting.upsert({ where: { key: ENABLED }, update: { value }, create: { key: ENABLED, value } });
}

// ----------------------------------------------------------------- chaves

export function listAssistantKeys(userId: string) {
  return prisma.assistantKey.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, createdAt: true, expiresAt: true, lastUsedAt: true },
  });
}

/** Cria e devolve a chave, que não dá para ver de novo. `sessionId` é null sem login. */
export async function createAssistantKey(userId: string, sessionId: string | null, input: { name?: unknown; days?: unknown }): Promise<string> {
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 60) : "";
  if (!name) throw new OperationError("Dê um nome à conexão.");
  const days = input.days;
  if (typeof days !== "number" || !KEY_DAYS.includes(days)) throw new OperationError("Validade inválida.");
  if (!(await assistantsEnabled())) throw new OperationError("O acesso de assistentes está desligado.", 409);

  const key = PREFIX + newToken();
  const now = Date.now();
  await prisma.$transaction(async (tx) => {
    // Grava primeiro, como em createSession: se a senha acabou de ser trocada e esta sessão
    // já caiu, a chave não pode nascer depois da limpeza.
    await tx.assistantKey.create({ data: { userId, name, tokenHash: hashToken(key), createdAt: new Date(now), expiresAt: new Date(now + days * DAY) } });
    if (sessionId && !(await tx.session.count({ where: { id: sessionId, userId } }))) throw new OperationError("Entre para continuar.", 401);
    if ((await tx.assistantKey.count({ where: { userId } })) > MAX_KEYS) throw new OperationError(`São no máximo ${MAX_KEYS} conexões. Revogue uma antes.`, 409);
  });
  return key;
}

export async function revokeAssistantKey(userId: string, id: string): Promise<void> {
  const r = await prisma.assistantKey.deleteMany({ where: { userId, id } });
  if (!r.count) throw new OperationError("Conexão não encontrada.", 404);
}

/** Quem está chamando, pelo cabeçalho Authorization; null se a chave não vale. */
export async function readAssistant(req: Request): Promise<Assistant | null> {
  const token = /^Bearer +(\S+)$/i.exec(req.headers.get("authorization")?.trim() ?? "")?.[1];
  if (!token) return null;
  const key = await prisma.assistantKey.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: { select: { disabledAt: true } } } });
  const now = Date.now();
  if (!key || +key.expiresAt <= now || key.user.disabledAt) return null;
  if (now - +(key.lastUsedAt ?? 0) > TOUCH_MS) await prisma.assistantKey.updateMany({ where: { id: key.id }, data: { lastUsedAt: new Date(now) } });
  return { keyId: key.id, userId: key.userId, expiresAt: key.expiresAt };
}
