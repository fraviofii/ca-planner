/**
 * Toda rota de /api passa por um destes, que decide quem pode chamá-la:
 *
 *  - withUser: os dados de quem pediu. Recebe um banco que só enxerga essa pessoa.
 *  - withAccount: a própria conta (senha, sessões); só existe com login.
 *  - withAdmin: contas dos outros; só para administradores, e sem acesso a finanças.
 *  - publicRoute: antes de entrar (login, link de senha).
 *
 * Um teste confere que nenhuma rota ficou de fora e qual é o nível de cada uma.
 */
import { AccountError } from "@ca-planner/core/server/auth/users";
import { isLoopbackRequest, isSameOrigin } from "@ca-planner/core/server/auth/origin";
import { readSession, type AuthUser } from "@ca-planner/core/server/auth/sessions";
import { dbFor, type Db } from "@ca-planner/core/server/db";
import { isLocalMode } from "@ca-planner/core/server/mode";
import { localUserId } from "@ca-planner/core/server/owner";

type Context<P> = { params: Promise<P> };
export type Access = "user" | "account" | "admin" | "public";

const ACCESS = Symbol.for("ca-planner.access");

const fail = (status: number, error: string) => Response.json({ error }, { status });

/** O que vale para todas: de onde veio o pedido, erros de conta e nada em cache. */
function route<P>(access: Access, handler: (req: Request, ctx: Context<P>) => Promise<Response>) {
  const wrapped = async (req: Request, ctx: Context<P>): Promise<Response> => {
    let resp: Response;
    if (isLocalMode() && !isLoopbackRequest(req)) resp = fail(403, "Sem login, o CA Planner só atende esta máquina.");
    else if (!isSameOrigin(req)) resp = fail(403, "Pedido recusado: veio de outro endereço.");
    else {
      try {
        resp = await handler(req, ctx);
      } catch (e) {
        if (!(e instanceof AccountError)) throw e;
        resp = fail(e.status, e.message);
      }
    }
    if (!resp.headers.has("Cache-Control")) resp.headers.set("Cache-Control", "no-store");
    return resp;
  };
  return Object.assign(wrapped, { [ACCESS]: access });
}

const signedOut = () => fail(401, "Entre para continuar.");
const noAccounts = () => fail(404, "Sem login, não há contas de usuário.");

export function withUser<P = Record<string, never>>(handler: (db: Db, req: Request, ctx: Context<P> & { userId: string }) => Promise<Response>) {
  return route<P>("user", async (req, { params }) => {
    const userId = isLocalMode() ? await localUserId() : (await readSession(req))?.id;
    return userId ? handler(dbFor(userId), req, { params, userId }) : signedOut();
  });
}

export function withAccount<P = Record<string, never>>(handler: (user: AuthUser, req: Request, ctx: Context<P>) => Promise<Response>) {
  return route<P>("account", async (req, ctx) => {
    if (isLocalMode()) return noAccounts();
    const user = await readSession(req);
    return user ? handler(user, req, ctx) : signedOut();
  });
}

export function withAdmin<P = Record<string, never>>(handler: (user: AuthUser, req: Request, ctx: Context<P>) => Promise<Response>) {
  return route<P>("admin", async (req, ctx) => {
    if (isLocalMode()) return noAccounts();
    const user = await readSession(req);
    if (!user) return signedOut();
    return user.role === "ADMIN" ? handler(user, req, ctx) : fail(403, "Só para administradores.");
  });
}

export function publicRoute(handler: (req: Request) => Promise<Response>, { local = false } = {}) {
  return route<Record<string, never>>("public", async (req) => (isLocalMode() && !local ? noAccounts() : handler(req)));
}

/** O nível de uma rota; undefined se ela não passou por aqui. */
export function accessOf(handler: unknown): Access | undefined {
  return typeof handler === "function" ? (handler as { [ACCESS]?: Access })[ACCESS] : undefined;
}

/** O corpo JSON como objeto; vazio se veio outra coisa. */
export async function jsonBody(req: Request): Promise<Record<string, unknown>> {
  const body: unknown = await req.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}
