/**
 * Freio contra adivinhação de senha. Fica na memória: há um servidor só, e reiniciar
 * apenas zera a contagem.
 *
 * Conta por e-mail e, atrás de um proxy confiável (TRUST_PROXY), também por endereço de
 * rede. Sem proxy o endereço vem de um cabeçalho que o próprio visitante escolhe, e um
 * limite geral deixaria qualquer um impedir todos de entrar; ali o que protege a máquina é
 * a fila curta de passwords.ts.
 */
import { createHash } from "node:crypto";
import { isIPv6 } from "node:net";

const WINDOW_MS = 15 * 60_000;
const PER_ACCOUNT = 10;
const PER_ADDRESS = 30;
const PER_ASSISTANT = 300;
const MAX_ENTRIES = 20_000;

const attempts = new Map<string, { count: number; since: number }>();

function hit(key: string, max: number): boolean {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || now - entry.since >= WINDOW_MS) {
    attempts.delete(key); // volta para o fim da fila de descarte
    attempts.set(key, { count: 1, since: now });
    // Cheio de e-mails inventados: saem os mais antigos.
    if (attempts.size > MAX_ENTRIES) attempts.delete(attempts.keys().next().value!);
    return true;
  }
  if (entry.count >= max) return false;
  entry.count++;
  return true;
}

const accountKey = (email: string) => `conta:${createHash("sha256").update(email).digest("hex")}`;

/** Em IPv6 cada casa recebe um bloco /64 inteiro: conta o bloco, não o endereço. */
export function addressKey(address: string): string {
  const ip = address.split("%")[0]!;
  if (!isIPv6(ip) || ip.includes(".")) return ip.replace(/^::ffff:/i, "");
  const [head = "", tail] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  return full.slice(0, 4).map((h) => parseInt(h, 16).toString(16)).join(":") + "::/64";
}

/** Registra a tentativa *antes* de conferir a senha; false = passou do limite. */
export function allowAttempt(req: Request, email: string): boolean {
  // O último endereço da lista é o que o nosso proxy viu; os anteriores são do visitante.
  const address = process.env.TRUST_PROXY === "true" ? req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() : null;
  if (address && !hit(`rede:${addressKey(address)}`, PER_ADDRESS)) return false;
  return hit(accountKey(email), PER_ACCOUNT);
}

/** Entrou: as tentativas erradas daquela conta deixam de contar. */
export function clearAttempts(email: string) {
  attempts.delete(accountKey(email));
}

/** Um assistente em laço não pode ocupar o servidor; uma conversa normal nem chega perto. */
export const allowAssistant = (keyId: string) => hit(`assistente:${keyId}`, PER_ASSISTANT);

export function resetLimiter() {
  attempts.clear();
}
