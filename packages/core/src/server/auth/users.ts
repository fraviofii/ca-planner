/** Contas: convite, senha, nível, desativação. Nada aqui lê ou devolve dados financeiros. */
import { prisma } from "../prisma";
import { defaultCategoryRows } from "../default-categories";
import { LOCAL_USER_ID } from "../owner";
import { AccountError } from "./error";
import { hashPassword, passwordProblem, verifyPassword } from "./passwords";
import { hashToken, newToken } from "./tokens";

const HOUR = 3_600_000;
const LIFETIME = { INVITE: 72 * HOUR, RESET: HOUR, SETUP: 24 * HOUR } as const;
export type LinkPurpose = keyof typeof LIFETIME;

export const isRole = (v: unknown): v is "USER" | "ADMIN" => v === "USER" || v === "ADMIN";

export function normalizeEmail(v: unknown): string | null {
  const email = typeof v === "string" ? v.trim().toLowerCase() : "";
  return /^[^\s@]+@[^\s@]+$/.test(email) && email.length <= 254 ? email : null;
}

function cleanName(v: unknown): string {
  const name = typeof v === "string" ? v.trim().slice(0, 100) : "";
  if (!name) throw new AccountError("Nome obrigatório.");
  return name;
}

/** Quem mexe em contas passa um de cada vez: senão dois administradores se removeriam juntos. */
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

const isDuplicate = (e: unknown) => (e as { code?: string }).code === "P2002";
const ACTIVE_ADMIN = { role: "ADMIN", disabledAt: null, passwordHash: { not: null } } as const;

export async function hasActiveAdmin(): Promise<boolean> {
  return (await prisma.user.count({ where: ACTIVE_ADMIN })) > 0;
}

// ------------------------------------------------------------------ entrar

/** Quem acabou de provar a senha. O hash vai junto para a sessão só nascer se ele ainda valer. */
export interface Verified {
  id: string;
  passwordHash: string;
}

/** Confere e-mail e senha. Devolve null para qualquer motivo, sem dizer qual. */
export async function checkLogin(email: string, password: string): Promise<Verified | null> {
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, passwordHash: true, disabledAt: true } });
  const ok = await verifyPassword(password, user?.passwordHash);
  return ok && user?.passwordHash && !user.disabledAt ? { id: user.id, passwordHash: user.passwordHash } : null;
}

export async function changePassword(userId: string, current: string, next: unknown, keepSessionId: string): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, passwordHash: true } });
  if (!(await verifyPassword(current, user.passwordHash))) throw new AccountError("A senha atual não confere.", 403);
  const problem = passwordProblem(next, user.email);
  if (problem) throw new AccountError(problem);
  const passwordHash = await hashPassword(next as string);
  await prisma.$transaction(async (tx) => {
    // Só troca a senha que foi conferida: um link usado neste meio-tempo prevalece.
    const changed = await tx.user.updateMany({ where: { id: userId, passwordHash: user.passwordHash, disabledAt: null }, data: { passwordHash } });
    if (changed.count !== 1) throw new AccountError("A senha mudou enquanto isso. Entre de novo.", 409);
    await tx.session.deleteMany({ where: { userId, id: { not: keepSessionId } } });
    await tx.passwordToken.deleteMany({ where: { userId } });
    await tx.assistantKey.deleteMany({ where: { userId } });
  });
}

// ------------------------------------------------------------------- links

async function issueToken(purpose: LinkPurpose, userId: string | null): Promise<string> {
  const token = newToken();
  await prisma.$transaction([
    prisma.passwordToken.deleteMany({ where: { userId } }), // o link novo cancela o anterior
    prisma.passwordToken.create({ data: { userId, purpose, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + LIFETIME[purpose]) } }),
  ]);
  return token;
}

/** O link que cria o primeiro administrador; null se já existe um. */
export async function issueSetupToken(): Promise<string | null> {
  return (await hasActiveAdmin()) ? null : issueToken("SETUP", null);
}

async function findLink(token: unknown) {
  if (typeof token !== "string" || !token) return null;
  const link = await prisma.passwordToken.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  if (!link || link.usedAt || +link.expiresAt <= Date.now() || link.user?.disabledAt) return null;
  if (link.purpose === "SETUP" && (await hasActiveAdmin())) return null;
  return link;
}

const BAD_LINK = "Este link não vale mais. Peça outro ao administrador.";

export async function describeLink(token: unknown): Promise<{ purpose: LinkPurpose; name: string | null; email: string | null }> {
  const link = await findLink(token);
  if (!link) throw new AccountError(BAD_LINK, 410);
  return { purpose: link.purpose as LinkPurpose, name: link.user?.name ?? null, email: link.user?.email ?? null };
}

/** Usa o link: define a senha (e cria o administrador, no primeiro). Devolve o usuário. */
export async function redeemLink(token: unknown, input: { password?: unknown; name?: unknown; email?: unknown }): Promise<Verified & { email: string }> {
  const link = await findLink(token);
  if (!link) throw new AccountError(BAD_LINK, 410);
  const setup = link.purpose === "SETUP";
  const email = setup ? normalizeEmail(input.email) : link.user!.email;
  if (!email) throw new AccountError("E-mail inválido.");
  const name = setup ? cleanName(input.name) : "";
  const problem = passwordProblem(input.password, email);
  if (problem) throw new AccountError(problem);
  const passwordHash = await hashPassword(input.password as string);

  return oneAtATime(async () => {
    if (setup && (await hasActiveAdmin())) throw new AccountError(BAD_LINK, 410);
    try {
      return await prisma.$transaction(async (tx) => {
        // Marcar como usado é o que decide a corrida entre dois cliques no mesmo link.
        const used = await tx.passwordToken.updateMany({ where: { id: link.id, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
        if (used.count !== 1) throw new AccountError(BAD_LINK, 410);
        if (setup) return { id: await insertUser(tx, { email, name, role: "ADMIN", passwordHash }), email, passwordHash };
        const updated = await tx.user.updateMany({ where: { id: link.userId!, disabledAt: null }, data: { passwordHash } });
        if (updated.count !== 1) throw new AccountError(BAD_LINK, 410);
        await tx.session.deleteMany({ where: { userId: link.userId! } });
        await tx.assistantKey.deleteMany({ where: { userId: link.userId! } });
        return { id: link.userId!, email, passwordHash };
      });
    } catch (e) {
      if (isDuplicate(e)) throw new AccountError("Já existe um usuário com esse e-mail.", 409);
      throw e;
    }
  });
}

// ---------------------------------------------------------- administração

type SystemTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

async function insertUser(tx: SystemTx, data: { email: string; name: string; role: string; passwordHash?: string }): Promise<string> {
  const user = await tx.user.create({ data });
  const { groups, categories } = defaultCategoryRows(user.id);
  await tx.categoryGroup.createMany({ data: groups });
  await tx.category.createMany({ data: categories });
  return user.id;
}

export async function listUsers() {
  const users = await prisma.user.findMany({
    where: { id: { not: LOCAL_USER_ID } },
    orderBy: { name: "asc" },
    omit: { passwordHash: false },
    include: { sessions: { orderBy: { lastSeenAt: "desc" }, take: 1, select: { lastSeenAt: true } } },
  });
  return users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    status: u.disabledAt ? "DISABLED" : u.passwordHash ? "ACTIVE" : "INVITED",
    lastSeenAt: u.sessions[0]?.lastSeenAt ?? null,
  }));
}

export async function inviteUser(input: { name?: unknown; email?: unknown; role?: unknown }): Promise<{ id: string; token: string }> {
  const name = cleanName(input.name);
  const email = normalizeEmail(input.email);
  if (!email) throw new AccountError("E-mail inválido.");
  const role = input.role ?? "USER";
  if (!isRole(role)) throw new AccountError("Nível inválido.");
  try {
    const id = await prisma.$transaction((tx) => insertUser(tx, { email, name, role }));
    return { id, token: await issueToken("INVITE", id) };
  } catch (e) {
    if (isDuplicate(e)) throw new AccountError("Já existe um usuário com esse e-mail.", 409);
    throw e;
  }
}

async function findUser(id: string) {
  const user = id === LOCAL_USER_ID ? null : await prisma.user.findUnique({ where: { id }, omit: { passwordHash: false } });
  if (!user) throw new AccountError("Usuário não encontrado.", 404);
  return user;
}

/**
 * Convite novo para quem ainda não entrou; troca de senha para quem já tem uma.
 *
 * Um link de troca dá acesso à conta da pessoa, então `confirm` decide se quem pede pode
 * mesmo: a rota confere a senha do administrador, e uma sessão esquecida aberta não basta.
 */
export async function issueUserLink(id: string, confirm?: () => Promise<void>): Promise<{ token: string; purpose: LinkPurpose }> {
  const user = await findUser(id);
  if (user.disabledAt) throw new AccountError("Reative o usuário antes de gerar um link.", 409);
  const purpose = user.passwordHash ? "RESET" : "INVITE";
  if (purpose === "RESET") await confirm?.();
  return { token: await issueToken(purpose, id), purpose };
}

async function requireAnotherAdmin(id: string) {
  const user = await findUser(id);
  const isActiveAdmin = user.role === "ADMIN" && !user.disabledAt && user.passwordHash;
  if (isActiveAdmin && !(await prisma.user.count({ where: { ...ACTIVE_ADMIN, id: { not: id } } }))) {
    throw new AccountError("Este é o único administrador ativo. Promova outra pessoa antes.", 409);
  }
}

export function updateUser(id: string, input: { name?: unknown; role?: unknown; disabled?: unknown }): Promise<void> {
  return oneAtATime(async () => {
    const user = await findUser(id);
    const data: { name?: string; role?: string; disabledAt?: Date | null } = {};
    if (input.name !== undefined) data.name = cleanName(input.name);
    if (input.role !== undefined) {
      if (!isRole(input.role)) throw new AccountError("Nível inválido.");
      data.role = input.role;
    }
    if (input.disabled !== undefined) {
      if (typeof input.disabled !== "boolean") throw new AccountError("disabled deve ser booleano.");
      data.disabledAt = input.disabled ? (user.disabledAt ?? new Date()) : null;
    }
    if (!Object.keys(data).length) throw new AccountError("Nada para atualizar.");
    if (data.role === "USER" || data.disabledAt) await requireAnotherAdmin(id);
    await prisma.$transaction([
      prisma.user.update({ where: { id }, data }),
      ...(data.disabledAt
        ? [prisma.session.deleteMany({ where: { userId: id } }), prisma.passwordToken.deleteMany({ where: { userId: id } }), prisma.assistantKey.deleteMany({ where: { userId: id } })]
        : []),
    ]);
  });
}

/** Apaga a pessoa e tudo que é dela. `confirmEmail` evita apagar a pessoa errada. */
export function deleteUser(id: string, confirmEmail: unknown): Promise<void> {
  return oneAtATime(async () => {
    const user = await findUser(id);
    if (normalizeEmail(confirmEmail) !== user.email) throw new AccountError("Confirme com o e-mail do usuário.");
    await requireAnotherAdmin(id);
    await prisma.user.delete({ where: { id } });
  });
}
