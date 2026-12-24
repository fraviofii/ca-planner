/**
 * Toda rota passa por aqui: descobre de quem é o pedido e entrega um banco que só enxerga
 * os dados dessa pessoa. Um teste confere que nenhuma rota de /api ficou de fora.
 */
import { dbFor, type Db } from "@ca-planner/core/server/db";
import { requestUserId } from "@ca-planner/core/server/owner";

interface Context<P> {
  params: Promise<P>;
  userId: string;
}

type Handler<P> = (db: Db, req: Request, ctx: Context<P>) => Promise<Response>;

const WRAPPED = Symbol.for("ca-planner.with-user");

export function withUser<P = Record<string, never>>(handler: Handler<P>) {
  const route = async (req: Request, { params }: { params: Promise<P> }): Promise<Response> => {
    const userId = await requestUserId(req);
    return handler(dbFor(userId), req, { params, userId });
  };
  return Object.assign(route, { [WRAPPED]: true });
}

export function isWrapped(route: unknown): boolean {
  return typeof route === "function" && WRAPPED in route;
}
