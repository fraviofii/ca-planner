/** Senhas com scrypt, do próprio Node. Cada conta leva uns 0,3 s e 128 MB, de propósito. */
import { AccountError } from "./error";
import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

const LOG_N = 17;
const R = 8;
const P = 1;
const KEY_LENGTH = 32;

export const MIN_PASSWORD = 12;
const MAX_PASSWORD = 200;

/** O que há de errado com a senha, ou null. */
export function passwordProblem(password: unknown, email?: string | null): string | null {
  if (typeof password !== "string" || password.length < MIN_PASSWORD) return `A senha precisa de pelo menos ${MIN_PASSWORD} caracteres.`;
  if (password.length > MAX_PASSWORD) return `A senha pode ter no máximo ${MAX_PASSWORD} caracteres.`;
  if (new Set(password).size < 4) return "Essa senha é fácil demais de adivinhar.";
  if (email && password.toLowerCase() === email.toLowerCase()) return "A senha não pode ser o e-mail.";
  return null;
}

// Poucas contas ao mesmo tempo: muitas tentativas juntas esgotariam a memória.
const MAX_PARALLEL = 2;
const MAX_WAITING = 20;
let running = 0;
const waiting: Array<() => void> = [];

async function derive(password: string, salt: Buffer, logN: number, r: number, p: number, length: number): Promise<Buffer> {
  if (running >= MAX_PARALLEL && waiting.length >= MAX_WAITING) throw new AccountError("Servidor ocupado. Tente de novo em instantes.", 503);
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  try {
    const N = 2 ** logN;
    const options: ScryptOptions = { N, r, p, maxmem: 256 * N * r };
    return await new Promise((resolve, reject) => scrypt(password.normalize("NFC"), salt, length, options, (e, key) => (e ? reject(e) : resolve(key))));
  } finally {
    const next = waiting.shift();
    if (next) next(); // passa a vaga adiante
    else running--;
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, LOG_N, R, P, KEY_LENGTH);
  return ["scrypt", LOG_N, R, P, salt.toString("base64"), key.toString("base64")].join("$");
}

/** Sem hash (e-mail que não existe) gasta o mesmo tempo, para a demora não contar nada. */
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const [kind, logN, r, p, salt, key] = (stored ?? "").split("$");
  if (kind !== "scrypt" || !salt || !key) {
    await derive(password, Buffer.alloc(16), LOG_N, R, P, KEY_LENGTH);
    return false;
  }
  const expected = Buffer.from(key, "base64");
  const actual = await derive(password, Buffer.from(salt, "base64"), Number(logN), Number(r), Number(p), expected.length);
  return timingSafeEqual(actual, expected);
}
