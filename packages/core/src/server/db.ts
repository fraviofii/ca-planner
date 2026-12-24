/**
 * O banco visto por um usuário só.
 *
 * `dbFor(userId)` devolve um cliente do Prisma que põe o dono em toda leitura, alteração e
 * exclusão. Uma rota que esqueça de filtrar não vaza nada. Quem cria informa `userId:
 * db.$userId`, e qualquer outro valor é recusado.
 *
 * Na dúvida, recusa: modelo, operação ou formato que este arquivo não conhece dá erro, em
 * vez de passar sem filtro. Por isso também não há SQL direto nem escrita aninhada
 * (`account: { create: … }`) — use os ids (`accountId`).
 */
import { prisma } from "./prisma";

type Json = Record<string, any>;

interface Rule {
  /** Filtro que restringe o modelo ao dono. */
  owner: (userId: string) => Json;
  /** O modelo tem `userId` próprio (os outros são de quem for dono do pai). */
  owned: boolean;
  /** Chaves estrangeiras: coluna → [relação, modelo]. O alvo tem de ser do mesmo dono. */
  refs: Record<string, [relation: string, model: string]>;
}

const own = (refs: Rule["refs"] = {}): Rule => ({ owned: true, owner: (userId) => ({ userId }), refs });

const RULES: Record<string, Rule> = {
  Connection: own(),
  Account: own({ connectionId: ["connection", "Connection"] }),
  CategoryGroup: own(),
  Category: own({ groupId: ["group", "CategoryGroup"] }),
  Transaction: own({ accountId: ["account", "Account"], categoryId: ["category", "Category"] }),
  Setting: own(),
  PlanItem: own({ categoryId: ["category", "Category"], accountId: ["account", "Account"] }),
  PlanItemException: {
    owned: false,
    owner: (userId) => ({ item: { userId } }),
    refs: { itemId: ["item", "PlanItem"], categoryId: ["category", "Category"], accountId: ["account", "Account"] },
  },
  PlanMatch: {
    owned: false,
    owner: (userId) => ({ transaction: { userId } }),
    refs: { transactionId: ["transaction", "Transaction"], itemId: ["item", "PlanItem"] },
  },
};

const FILTERED = new Set([
  "findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany",
  "count", "aggregate", "groupBy", "update", "updateMany", "delete", "deleteMany", "upsert",
]);

const isPlain = (v: unknown): v is Json => typeof v === "object" && v !== null && !(v instanceof Date);

/** Soma o filtro do dono ao que já havia (sem tirar de cima a chave única que o Prisma exige). */
function restrict(where: Json | undefined, owner: Json): Json {
  const and = where?.AND === undefined ? [] : Array.isArray(where.AND) ? where.AND : [where.AND];
  return { ...where, AND: [...and, owner] };
}

function checkOwner(model: string, data: Json, userId: string) {
  if ("userId" in data && data.userId !== userId) throw new Error(`${model}: o dono tem de ser o usuário deste cliente.`);
}

/**
 * Troca as chaves estrangeiras por `connect` com o dono junto: se o alvo for de outro
 * usuário, o Prisma responde como se ele não existisse, na mesma transação.
 */
function writeData(model: string, data: Json, userId: string, creating: boolean): Json {
  const rule = RULES[model]!;
  checkOwner(model, data, userId);
  const out: Json = {};
  for (const [key, value] of Object.entries(data)) {
    if (key === "userId") continue; // conferido acima; vai como relação no fim
    const ref = rule.refs[key];
    if (!ref) {
      if (isPlain(value)) throw new Error(`${model}.${key}: escrita aninhada não passa pelo cliente restrito.`);
      out[key] = value;
      continue;
    }
    const [relation, target] = ref;
    if (value === undefined) continue;
    if (value === null) {
      if (!creating) out[relation] = { disconnect: true };
    } else if (typeof value === "string") {
      out[relation] = { connect: { id: value, AND: [RULES[target]!.owner(userId)] } };
    } else {
      throw new Error(`${model}.${key}: esperado um id.`);
    }
  }
  if (creating && rule.owned) out.user = { connect: { id: userId } };
  return out;
}

/**
 * `updateMany` não aceita relações, então a posse do alvo é conferida antes, por fora.
 * Não use com chave estrangeira dentro de $transaction: a conferência não veria o que a
 * transação ainda não gravou.
 */
async function checkManyData(model: string, data: Json, userId: string) {
  const { refs } = RULES[model]!;
  checkOwner(model, data, userId);
  for (const [key, value] of Object.entries(data)) {
    if (value === null || value === undefined) continue;
    if (!refs[key]) {
      if (isPlain(value)) throw new Error(`${model}.${key}: escrita aninhada não passa pelo cliente restrito.`);
      continue;
    }
    const target = refs[key][1];
    const delegate = (prisma as unknown as Record<string, any>)[target[0]!.toLowerCase() + target.slice(1)];
    if (typeof value !== "string" || !(await delegate.count({ where: { AND: [{ id: value }, RULES[target]!.owner(userId)] } }))) {
      throw new Error(`${model}.${key}: registro não encontrado.`);
    }
  }
}

export function dbFor(userId: string) {
  if (!userId) throw new Error("dbFor precisa de um usuário.");
  return prisma.$extends({
    name: "dono",
    client: { $userId: userId },
    query: {
      async $allOperations({ model, operation, args, query }) {
        const rule = model ? RULES[model] : undefined;
        if (!model || !rule) throw new Error(`${model ?? "SQL"}.${operation}: fora do alcance do cliente restrito.`);
        const input = { ...((args as Json | undefined) ?? {}) };

        if (operation === "create") {
          input.data = writeData(model, input.data, userId, true);
        } else if (FILTERED.has(operation)) {
          input.where = restrict(input.where, rule.owner(userId));
          if (operation === "update") input.data = writeData(model, input.data, userId, false);
          if (operation === "updateMany") await checkManyData(model, input.data, userId);
          if (operation === "upsert") {
            input.create = writeData(model, input.create, userId, true);
            input.update = writeData(model, input.update, userId, false);
          }
        } else {
          throw new Error(`${model}.${operation}: operação não prevista no cliente restrito.`);
        }
        return query(input as typeof args);
      },
    },
  });
}

export type Db = ReturnType<typeof dbFor>;
/** O mesmo cliente dentro de `db.$transaction(async (tx) => …)`. */
export type Tx = Parameters<Parameters<Db["$transaction"]>[0]>[0];
