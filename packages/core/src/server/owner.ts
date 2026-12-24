import { prisma } from "./prisma";

/** O único usuário do app autônomo. */
export const LOCAL_USER_ID = "local";

let ready: Promise<string> | null = null;

/** Garante que o usuário local existe (num banco novo ele não vem da migração). */
export function localUserId(): Promise<string> {
  ready ??= prisma.user
    .upsert({ where: { id: LOCAL_USER_ID }, update: {}, create: { id: LOCAL_USER_ID, name: "Usuário local" } })
    .then((u) => u.id)
    .catch((e) => {
      ready = null; // tenta de novo na próxima
      throw e;
    });
  return ready;
}

/** De quem é este pedido. Por enquanto só existe o usuário local; o login entra aqui. */
export async function requestUserId(_req: Request): Promise<string> {
  return localUserId();
}
