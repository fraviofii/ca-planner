import { prisma } from "../prisma";
import { publicUrl } from "../mode";
import { AccountError } from "./error";
import type { Verified } from "./users";
import { hashToken, newToken } from "./tokens";

const DAY = 86_400_000;
export const IDLE_MS = 30 * DAY; // sem uso
export const MAX_MS = 90 * DAY; // no total
const TOUCH_MS = 3_600_000; // grava o último uso no máximo uma vez por hora

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: "USER" | "ADMIN";
  sessionId: string;
}

/**
 * Abre a sessão de quem acabou de provar a senha. Se nesse instante a senha foi trocada ou a
 * conta desativada, não abre: senão quem perdeu o acesso continuaria dentro.
 */
export async function createSession(user: Verified, userAgent: string | null): Promise<string> {
  const token = newToken();
  const now = new Date();
  await prisma.session.deleteMany({ where: { OR: [{ lastSeenAt: { lt: new Date(+now - IDLE_MS) } }, { createdAt: { lt: new Date(+now - MAX_MS) } }] } });
  await prisma.$transaction(async (tx) => {
    // Grava primeiro: a partir daí a troca de senha espera esta transação acabar.
    await tx.session.create({ data: { userId: user.id, tokenHash: hashToken(token), userAgent: userAgent?.slice(0, 300) ?? null, createdAt: now, lastSeenAt: now } });
    const valid = await tx.user.count({ where: { id: user.id, passwordHash: user.passwordHash, disabledAt: null } });
    if (!valid) throw new AccountError("E-mail ou senha incorretos.", 401);
  });
  return token;
}

/** Quem está por trás do cookie; null se não há sessão válida ou a pessoa foi desativada. */
export async function readSession(req: Request): Promise<AuthUser | null> {
  const token = cookieToken(req);
  if (!token) return null;
  const session = await prisma.session.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  if (!session) return null;
  const now = Date.now();
  const { user } = session;
  if (now - +session.lastSeenAt > IDLE_MS || now - +session.createdAt > MAX_MS || user.disabledAt || !user.email) return null;
  if (now - +session.lastSeenAt > TOUCH_MS) {
    await prisma.session.updateMany({ where: { id: session.id }, data: { lastSeenAt: new Date(now) } });
  }
  return { id: user.id, name: user.name, email: user.email, role: user.role === "ADMIN" ? "ADMIN" : "USER", sessionId: session.id };
}

export async function endSession(req: Request): Promise<void> {
  const token = cookieToken(req);
  if (token) await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
}

export function listSessions(userId: string) {
  return prisma.session.findMany({ where: { userId }, orderBy: { lastSeenAt: "desc" }, select: { id: true, userAgent: true, createdAt: true, lastSeenAt: true } });
}

/** Encerra uma sessão da pessoa, ou (sem id) todas menos a atual. Devolve quantas. */
export async function endOwnSessions(user: AuthUser, id?: string): Promise<number> {
  const r = await prisma.session.deleteMany({ where: { userId: user.id, id: id ?? { not: user.sessionId } } });
  return r.count;
}

// ---------------------------------------------------------------- cookie

const secure = () => publicUrl()?.startsWith("https://") ?? false;

/** Com https, o prefixo __Host- impede que outro subdomínio plante um cookie nosso. */
const cookieName = () => (secure() ? "__Host-ca_planner_session" : "ca_planner_session");

function cookieToken(req: Request): string | null {
  const name = cookieName();
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim() || null;
  }
  return null;
}

/** Valor do Set-Cookie; null apaga. */
export function sessionCookie(token: string | null): string {
  const age = token ? Math.floor(MAX_MS / 1000) : 0;
  return `${cookieName()}=${token ?? ""}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure() ? "; Secure" : ""}`;
}
