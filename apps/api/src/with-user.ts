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
import { AccountError } from "@ca-planner/core/server/auth/error";
import { OperationError } from "@ca-planner/core/server/operation-error";
import { isLoopbackRequest, isSameOrigin } from "@ca-planner/core/server/auth/origin";
import { readSession, type AuthUser } from "@ca-planner/core/server/auth/sessions";
import { dbFor, type Db } from "@ca-planner/core/server/db";
import { isLocalMode } from "@ca-planner/core/server/mode";
import { localUserId } from "@ca-planner/core/server/owner";

type Context<P> = { params: Promise<P> };
export type Access = "user" | "account" | "admin" | "public";

const ACCESS = Symbol.for("ca-planner.access");

const fail = (status: number, error: string) => Response.json({ error }, { status });

/**
 * O erro no registro do servidor, sem dados de ninguém: o Prisma põe na mensagem o registro
 * inteiro que tentou gravar, entre a primeira linha e o motivo.
 */
function logError(req: Request, e: unknown) {
  const error = e instanceof Error ? e : new Error(String(e));
  const lines = error.message.split("\n").filter((l) => l.trim());
  const message = error.name.startsWith("PrismaClient") && lines.length > 1 ? `${lines[0]} … ${lines.at(-1)}` : error.message;
  const frames = (error.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l));
  console.error([`${req.method} ${new URL(req.url).pathname}: ${error.name}: ${message}`, ...frames].join("\n"));
}

/** O que vale para todas: de onde veio o pedido, recusas das regras e nada em cache. */
function route<P>(access: Access, handler: (req: Request, ctx: Context<P>) => Promise<Response>) {
  const wrapped = async (req: Request, ctx: Context<P>): Promise<Response> => {
    let resp: Response;
    if (isLocalMode() && !isLoopbackRequest(req)) resp = fail(403, "Sem login, o CA Planner só atende esta máquina.");
    else if (!isSameOrigin(req)) resp = fail(403, "Pedido recusado: veio de outro endereço.");
    else {
      try {
        resp = await handler(req, ctx);
      } catch (e) {
        if (e instanceof OperationError) resp = fail(e.status, e.message);
        else {
          logError(req, e);
          resp = fail(500, "Erro inesperado no servidor.");
        }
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

const MAX_BODY = 16 * 1024;

/** Quem ainda não entrou não pode encher a memória do servidor: para de ler no limite. */
async function limitedText(req: Request): Promise<string> {
  if (!req.body) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of req.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new AccountError("Pedido grande demais.", 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** O corpo JSON como objeto; vazio se veio outra coisa. */
export async function jsonBody(req: Request): Promise<Record<string, unknown>> {
  const text = await limitedText(req);
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* não era JSON */
  }
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}
