import { PrismaClient } from "@prisma/client";

/**
 * O cliente sem restrição: enxerga os dados de todos os usuários.
 *
 * Só quem cuida de contas e de donos pode usá-lo (a lista está em tests/isolation.test.ts). Rotas e regras recebem um
 * `Db`, que já vem preso a um usuário — ver db.ts.
 */
const create = () =>
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : [], // o erro é lançado de todo jeito; ver logError em with-user.ts
    // O dono não interessa a quem consulta, e assim nunca vai parar numa resposta da API.
    omit: {
      user: { passwordHash: true },
      connection: { userId: true },
      account: { userId: true },
      categoryGroup: { userId: true },
      category: { userId: true },
      transaction: { userId: true },
      setting: { userId: true },
      planItem: { userId: true },
    },
  });

// Em dev o Next recarrega módulos; guardamos a instância no global para não
// abrir uma conexão nova a cada hot reload.
const globalForPrisma = globalThis as unknown as { prisma?: ReturnType<typeof create> };

export const prisma = globalForPrisma.prisma ?? create();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
