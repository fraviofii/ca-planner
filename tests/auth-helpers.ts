/** O que os testes de login têm em comum: um "navegador" que guarda o cookie. */
import { vi } from "vitest";
import * as login from "@test-api/auth/login/route";
import * as me from "@test-api/auth/me/route";
import { resetLimiter } from "@test-server/auth/limiter";
import { hashPassword } from "@test-server/auth/passwords";
import { prisma } from "@test-server/prisma";
import { clear, raw } from "./helpers";

export const GOOD = "uma senha comprida";
export const OTHER = "outra senha comprida";
export const NAME = "ca_planner_session";
export let goodHash: string;

export type Browser = { cookie: string };
export const browser = (): Browser => ({ cookie: "" });

/** Chama a rota como um navegador, que guarda o cookie recebido. */
export async function send(b: Browser, handler: unknown, method: string, body?: unknown, more: { id?: string; query?: string; headers?: Record<string, string> } = {}) {
  const r = await raw(handler, `/api/x${more.query ?? ""}`, { method, body, params: { id: more.id ?? "" }, headers: { ...(b.cookie ? { cookie: b.cookie } : {}), ...more.headers } });
  const set = r.headers.get("set-cookie");
  if (set) b.cookie = set.includes("Max-Age=0") ? "" : set.split(";")[0]!;
  return { status: r.status, body: (await r.json()) as any, set, headers: r.headers };
}

export const addUser = (id: string, role = "USER") => prisma.user.create({ data: { id, name: id, email: `${id}@x.test`, role, passwordHash: goodHash } });

export async function signIn(id: string, pass = GOOD, headers?: Record<string, string>) {
  const b = browser();
  const r = await send(b, login.POST, "POST", { email: `${id}@x.test`, password: pass }, { headers });
  return { b, ...r };
}

export const whoAmI = async (b: Browser) => (await send(b, me.GET, "GET")).body.user?.id ?? null;
export const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
export const HOUR = 3_600_000;

/** Modo servidor, banco vazio e nenhuma tentativa contada. */
export async function freshServer() {
  process.env.CA_PLANNER_MODE = "server";
  delete process.env.PUBLIC_URL;
  delete process.env.TRUST_PROXY;
  resetLimiter();
  goodHash ??= await hashPassword(GOOD);
  await clear();
  await prisma.passwordToken.deleteMany();
}
