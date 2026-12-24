/**
 * Freio contra adivinhação de senha. Fica na memória: há um servidor só, e reiniciar
 * apenas zera a contagem.
 *
 * Conta por e-mail e, atrás de um proxy confiável (TRUST_PROXY), também por endereço de
 * rede. Sem proxy o endereço vem de um cabeçalho que o próprio visitante escolhe, então no
 * lugar dele há um limite geral.
 */
import { createHash } from "node:crypto";

const WINDOW_MS = 15 * 60_000;
const PER_ACCOUNT = 10;
const PER_ADDRESS = 30;
const OVERALL = 200;

const attempts = new Map<string, { count: number; since: number }>();

function hit(key: string, max: number): boolean {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || now - entry.since >= WINDOW_MS) {
    attempts.set(key, { count: 1, since: now });
    return true;
  }
  if (entry.count >= max) return false;
  entry.count++;
  return true;
}

function prune() {
  if (attempts.size < 5_000) return;
  const now = Date.now();
  for (const [key, entry] of attempts) if (now - entry.since >= WINDOW_MS) attempts.delete(key);
}

const accountKey = (email: string) => `conta:${createHash("sha256").update(email).digest("hex")}`;

/** Registra a tentativa *antes* de conferir a senha; false = passou do limite. */
export function allowAttempt(req: Request, email: string): boolean {
  prune();
  // O último endereço da lista é o que o nosso proxy viu; os anteriores são do visitante.
  const address = process.env.TRUST_PROXY === "true" ? req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() : null;
  const shared = address ? hit(`rede:${address}`, PER_ADDRESS) : hit("geral", OVERALL);
  return shared && hit(accountKey(email), PER_ACCOUNT);
}

/** Entrou: as tentativas erradas daquela conta deixam de contar. */
export function clearAttempts(email: string) {
  attempts.delete(accountKey(email));
}

export function resetLimiter() {
  attempts.clear();
}
