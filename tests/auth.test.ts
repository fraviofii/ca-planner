/** Os dois modos do servidor, entrar e sair, limite de tentativas e origem dos pedidos. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as me from "@test-api/auth/me/route";
import * as login from "@test-api/auth/login/route";
import * as logout from "@test-api/auth/logout/route";
import * as users from "@test-api/admin/users/route";
import * as categories from "@test-api/categories/route";
import * as config from "@test-api/config/route";
import { resetLimiter } from "@test-server/auth/limiter";
import { hashPassword } from "@test-server/auth/passwords";
import { prisma } from "@test-server/prisma";
import { call } from "./helpers";
import { freshServer, GOOD, NAME, goodHash, browser, send, addUser, signIn, whoAmI, later, HOUR } from "./auth-helpers";
import { createSession } from "@test-server/auth/sessions";

beforeEach(freshServer);

describe("modos", () => {
  it("sem configuração, pede login; valor inválido não vira modo local", async () => {
    delete process.env.CA_PLANNER_MODE;
    expect((await send(browser(), categories.GET, "GET")).status).toBe(401);
    process.env.CA_PLANNER_MODE = "Local";
    await expect(send(browser(), categories.GET, "GET")).rejects.toThrow("CA_PLANNER_MODE");
  });

  it("no modo local não há login nem contas, e só esta máquina é atendida", async () => {
    process.env.CA_PLANNER_MODE = "local";
    const get = (headers: Record<string, string>) => send(browser(), categories.GET, "GET", undefined, { headers });
    expect((await send(browser(), me.GET, "GET")).body).toEqual({ mode: "local", user: null });
    for (const host of ["127.0.0.1:3000", "localhost:3000", "[::1]:3000"]) expect((await get({ host })).status).toBe(200);
    for (const host of ["192.168.0.10:3000", "localhost.evil.test", "evil.test:3000"]) expect((await get({ host })).status).toBe(403);
    expect((await get({ host: "127.0.0.1:3001", "x-forwarded-host": "evil.test" })).status).toBe(403);
    expect((await send(browser(), login.POST, "POST", {})).status).toBe(404);
    expect((await send(browser(), users.GET, "GET")).status).toBe(404);
  });

  it("no servidor, ignora a Pluggy do ambiente e não conta onde está o banco", async () => {
    await addUser("ana");
    const { b } = await signIn("ana");
    process.env.PLUGGY_CLIENT_ID = process.env.PLUGGY_CLIENT_SECRET = "do-ambiente";
    try {
      expect((await send(b, config.GET, "GET")).body).toEqual({ pluggyConfigured: false, pluggySource: "none", databaseUrl: null });
      process.env.CA_PLANNER_MODE = "local";
      expect((await send(b, config.GET, "GET")).body).toMatchObject({ pluggySource: "env", databaseUrl: expect.stringContaining("test.db") });
    } finally {
      delete process.env.PLUGGY_CLIENT_ID;
      delete process.env.PLUGGY_CLIENT_SECRET;
    }
  });
});

describe("entrar e sair", () => {
  it("entra, é reconhecido, sai", async () => {
    await addUser("ana");
    const { b, status, set, headers } = await signIn("ana");
    expect(status).toBe(200);
    expect(set).toMatch(/^ca_planner_session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
    expect(headers.get("cache-control")).toBe("no-store");
    expect(await whoAmI(b)).toBe("ana");
    const old = { ...b };
    await send(b, logout.POST, "POST");
    expect(b.cookie).toBe("");
    expect(await whoAmI(old)).toBeNull(); // o cookie guardado também não serve mais
  });

  it("aceita o e-mail com maiúsculas e espaços", async () => {
    await addUser("ana");
    expect((await send(browser(), login.POST, "POST", { email: " ANA@x.test ", password: GOOD })).status).toBe(200);
  });

  it("com https o cookie é seguro e o de http não serve", async () => {
    await addUser("ana");
    const plain = await signIn("ana");
    process.env.PUBLIC_URL = "https://f.test/";
    const { b, set } = await signIn("ana");
    expect(set).toMatch(/^__Host-ca_planner_session=.*; Secure$/);
    expect(await whoAmI(b)).toBe("ana");
    expect(await whoAmI(plain.b)).toBeNull();
  });

  it("senha errada, e-mail desconhecido, convidado e desativado recebem a mesma resposta", async () => {
    await addUser("ana");
    await addUser("fora");
    await prisma.user.update({ where: { id: "fora" }, data: { disabledAt: new Date() } });
    await prisma.user.create({ data: { id: "nova", name: "nova", email: "nova@x.test" } });
    const answers = [await signIn("ana", "senha errada mesmo"), await signIn("ninguem"), await signIn("fora"), await signIn("nova")];
    for (const a of answers) expect({ status: a.status, body: a.body, set: a.set }).toEqual({ status: 401, body: { error: "E-mail ou senha incorretos." }, set: null });
  });

  it("o banco guarda só o hash da senha e do token", async () => {
    await addUser("ana");
    const { b } = await signIn("ana");
    const row = await prisma.session.findFirstOrThrow();
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(b.cookie).not.toContain(row.tokenHash);
    expect(await whoAmI({ cookie: `${NAME}=${row.tokenHash}` })).toBeNull();
    expect(goodHash).toMatch(/^scrypt\$17\$8\$1\$/);
    expect(await hashPassword(GOOD)).not.toBe(goodHash);
  });

  it("a sessão acaba com 30 dias sem uso ou 90 no total", async () => {
    await addUser("ana");
    const { b } = await signIn("ana");
    later(29 * 24 * HOUR);
    expect(await whoAmI(b)).toBe("ana"); // o uso renova os 30 dias
    later(29 * 24 * HOUR);
    expect(await whoAmI(b)).toBe("ana");
    later(29 * 24 * HOUR);
    expect(await whoAmI(b)).toBe("ana");
    later(4 * 24 * HOUR);
    expect(await whoAmI(b)).toBeNull();
    const again = await signIn("ana");
    later(31 * 24 * HOUR);
    expect(await whoAmI(again.b)).toBeNull();
  });
});

describe("limite de tentativas", () => {
  it("trava a conta depois de 10 erros, só ela, e libera em 15 minutos", async () => {
    await addUser("ana");
    await addUser("beto");
    for (let i = 0; i < 10; i++) expect((await signIn("ana", "errada")).status).toBe(401);
    expect((await signIn("ana")).status).toBe(429); // nem a certa
    expect((await signIn("beto")).status).toBe(200);
    later(15 * 60_000);
    expect((await signIn("ana")).status).toBe(200);
  }, 30_000);

  it("entrar zera a contagem da conta", async () => {
    await addUser("ana");
    for (let i = 0; i < 6; i++) await signIn("ana", "errada");
    await signIn("ana");
    for (let i = 0; i < 6; i++) expect((await signIn("ana", "errada")).status).toBe(401);
  }, 30_000);

  it("atrás do proxy conta pelo endereço que o proxy viu; sem proxy, não acredita no cabeçalho", async () => {
    const { allowAttempt } = await import("@test-server/auth/limiter");
    const from = (ip: string) => new Request("http://x/", { headers: { "x-forwarded-for": ip } });
    process.env.TRUST_PROXY = "true";
    for (let i = 0; i < 30; i++) expect(allowAttempt(from(`10.0.0.${i}, 5.5.5.5`), `a${i}@x`)).toBe(true);
    expect(allowAttempt(from("10.0.0.99, 5.5.5.5"), "b@x")).toBe(false);
    expect(allowAttempt(from("6.6.6.6"), "b@x")).toBe(true);
    // Um bloco IPv6 de casa conta como um endereço só.
    for (let i = 0; i < 30; i++) expect(allowAttempt(from(`2001:db8:1:2::${i.toString(16)}`), `d${i}@x`)).toBe(true);
    expect(allowAttempt(from("2001:0db8:0001:0002:ffff::1"), "e@x")).toBe(false);
    expect(allowAttempt(from("2001:db8:1:3::1"), "e@x")).toBe(true);
    delete process.env.TRUST_PROXY;
    // Sem proxy, e-mails inventados não impedem ninguém de entrar.
    for (let i = 0; i < 500; i++) expect(allowAttempt(from("5.5.5.5"), `c${i}@x`)).toBe(true);
  });
});

describe("abuso", () => {
  it("fila de senhas curta: o excesso é recusado na hora, e quem está na fila é atendido", async () => {
    await addUser("ana");
    const all = await Promise.all(Array.from({ length: 40 }, (_, i) => signIn(i ? `x${i}` : "ana")));
    const count = (status: number) => all.filter((r) => r.status === status).length;
    expect([count(200), count(401), count(503)]).toEqual([1, 21, 18]);
  }, 30_000);

  it("corpo enorme é recusado sem ser lido inteiro", async () => {
    let sent = 0;
    const body = new ReadableStream({ pull: (c) => { sent += 1024; c.enqueue(new Uint8Array(1024)); } }); // sem fim
    const req = new Request("http://localhost/", { method: "POST", body, headers: { host: "localhost" }, duplex: "half" } as RequestInit);
    expect((await login.POST(req, { params: Promise.resolve({}) })).status).toBe(413);
    expect(sent).toBeLessThan(64 * 1024);
  });

  it("um login conferido com a senha antiga não vira sessão depois da troca", async () => {
    await addUser("ana");
    const verified = { id: "ana", passwordHash: goodHash };
    await createSession(verified, null);
    await prisma.user.update({ where: { id: "ana" }, data: { passwordHash: "outro" } });
    await expect(createSession(verified, null)).rejects.toMatchObject({ status: 401 });
    await prisma.user.update({ where: { id: "ana" }, data: { passwordHash: goodHash, disabledAt: new Date() } });
    await expect(createSession(verified, null)).rejects.toMatchObject({ status: 401 });
    expect(await prisma.session.count()).toBe(1);
  });

  it("o app de desktop só atende a própria janela", async () => {
    process.env.CA_PLANNER_MODE = "local";
    process.env.CA_PLANNER_LOCAL_TOKEN = "sorteado";
    const get = (headers: Record<string, string>) => send(browser(), categories.GET, "GET", undefined, { headers });
    try {
      expect((await get({})).status).toBe(403);
      expect((await get({ "x-ca-planner-local": "outro" })).status).toBe(403);
      expect((await get({ "x-ca-planner-local": "sorteado" })).status).toBe(200);
    } finally {
      delete process.env.CA_PLANNER_LOCAL_TOKEN;
    }
  });
});

describe("origem do pedido", () => {
  it("recusa alterações vindas de outro site, inclusive com a sessão certa", async () => {
    await addUser("ana");
    const { b } = await signIn("ana");
    const post = (headers: Record<string, string>) => send(b, categories.POST, "POST", {}, { headers });
    for (const origin of ["https://evil.test", "null", "http://f.test:81"]) expect((await post({ host: "f.test", origin })).status, origin).toBe(403);
    expect((await post({ host: "f.test", origin: "http://f.test" })).status).toBe(400); // passou; falta o corpo
    expect((await post({ host: "127.0.0.1:3001", "x-forwarded-host": "localhost:3000", origin: "http://localhost:3000" })).status).toBe(400);
    expect((await send(browser(), login.POST, "POST", {}, { headers: { host: "f.test", origin: "https://evil.test" } })).status).toBe(403);
  });

  it("com PUBLIC_URL, vale o endereço configurado, com o protocolo", async () => {
    vi.stubEnv("NODE_ENV", "production");
    process.env.PUBLIC_URL = "https://f.test";
    const post = (origin: string) => send(browser(), logout.POST, "POST", undefined, { headers: { host: "interno:3000", origin } });
    expect((await post("https://f.test")).status).toBe(200);
    expect((await post("http://f.test")).status).toBe(403);
    expect((await post("http://interno:3000")).status).toBe(403);
    vi.unstubAllEnvs();
  });
});

it("as rotas de antes seguem iguais para o usuário local", async () => {
  process.env.CA_PLANNER_MODE = "local";
  expect((await call(categories.GET, "/api/categories")).status).toBe(200);
});
