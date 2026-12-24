import type { Db } from "./db";
import { isLocalMode } from "./mode";
import { decrypt, encrypt } from "./secrets";

export const SETTING_KEYS = {
  pluggyClientId: "pluggy.clientId",
  pluggyClientSecret: "pluggy.clientSecret",
} as const;

export async function getSetting(db: Db, key: string): Promise<string | null> {
  const row = await db.setting.findUnique({ where: { userId_key: { userId: db.$userId, key } } });
  if (!row) return null;
  try {
    return row.encrypted ? decrypt(row.value) : row.value;
  } catch {
    // chave local trocada ou arquivo perdido: trate como ausente, não como erro fatal
    return null;
  }
}

export async function setSetting(db: Db, key: string, value: string, { secret = false } = {}): Promise<void> {
  const stored = secret ? encrypt(value) : value;
  await db.setting.upsert({
    where: { userId_key: { userId: db.$userId, key } },
    update: { value: stored, encrypted: secret },
    create: { userId: db.$userId, key, value: stored, encrypted: secret },
  });
}

export async function deleteSetting(db: Db, key: string): Promise<void> {
  await db.setting.deleteMany({ where: { key } });
}

export interface PluggyCredentials {
  clientId: string;
  clientSecret: string;
}

export type CredentialSource = "db" | "env" | "none";

/**
 * Credenciais da Pluggy: banco primeiro; .env como retaguarda (útil na migração e em
 * automações). Devolve também a origem, para a interface mostrar.
 */
export async function getPluggyCredentials(db: Db): Promise<{ creds: PluggyCredentials | null; source: CredentialSource }> {
  const [clientId, clientSecret] = await Promise.all([
    getSetting(db, SETTING_KEYS.pluggyClientId),
    getSetting(db, SETTING_KEYS.pluggyClientSecret),
  ]);
  if (clientId && clientSecret) return { creds: { clientId, clientSecret }, source: "db" };
  // Num servidor o .env valeria para todo mundo: cada usuário usa as suas.
  if (isLocalMode() && process.env.PLUGGY_CLIENT_ID && process.env.PLUGGY_CLIENT_SECRET) {
    return { creds: { clientId: process.env.PLUGGY_CLIENT_ID, clientSecret: process.env.PLUGGY_CLIENT_SECRET }, source: "env" };
  }
  return { creds: null, source: "none" };
}

export async function savePluggyCredentials(db: Db, creds: PluggyCredentials): Promise<void> {
  await setSetting(db, SETTING_KEYS.pluggyClientId, creds.clientId);
  await setSetting(db, SETTING_KEYS.pluggyClientSecret, creds.clientSecret, { secret: true });
}

export async function clearPluggyCredentials(db: Db): Promise<void> {
  await deleteSetting(db, SETTING_KEYS.pluggyClientId);
  await deleteSetting(db, SETTING_KEYS.pluggyClientSecret);
}
