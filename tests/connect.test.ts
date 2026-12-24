/** CA Planner Connect: endereço, sessão, versões e o que chega (ou não) à página. */
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as about from "@test-api/about/route";
import { parseAddress, isPrivateIp } from "../apps/desktop/connect/address.cjs";
import { servePage } from "../apps/desktop/connect/pages.cjs";
import { createServerLink } from "../apps/desktop/connect/server.cjs";
import { createStore } from "../apps/desktop/connect/store.cjs";
import { call } from "./helpers";

const HTTPS = "https://f.test";
type Answer = (url: URL, init: any) => Response | Promise<Response>;

/** Um servidor de mentira e o que o Connect mandou para ele. */
function setup({ server = HTTPS as string | null, session = null as string | null, version = 1, about = {}, answer = (() => Response.json({ ok: 1 })) as Answer } = {}) {
  const sent: Array<{ url: string; headers: Record<string, string>; method: string; init: any }> = [];
  const state = { server, session, about: { app: "ca-planner", mode: "server", api: 1, oldestClient: 1, ...about } as unknown, answer };
  const link = createServerLink({
    clientVersion: version,
    userAgent: "teste",
    lookup: async (host: string) => ({ "casa.lan": [{ address: "192.168.0.10" }], "misto.test": [{ address: "10.0.0.1" }, { address: "8.8.8.8" }] })[host] ?? Promise.reject(new Error("ENOTFOUND")),
    store: { load: () => ({ server, session }), save: (s: any) => Object.assign(state, s) },
    fetch: (async (url: string, init: any) => {
      sent.push({ url, headers: init.headers ?? {}, method: init.method ?? "GET", init });
      return new URL(url).pathname === "/api/about" ? Response.json(state.about) : state.answer(new URL(url), init);
    }) as never,
  });
  const get = async (p: string, init?: RequestInit) => {
    const r = await link.forward(new Request(`http://ca-planner${p}`, init));
    return { status: r.status, headers: Object.fromEntries(r.headers), text: await r.text() };
  };
  const choose = async (address: unknown, accept?: unknown) => (await link.choose(address, accept)).json() as Promise<any>;
  return { link, sent, state, get, choose };
}
const cookie = (value: string) => new Response("{}", { headers: { "Set-Cookie": value, "Content-Type": "application/json", "X-Interno": "1" } });

describe("endereço", () => {
  it("completa o que a pessoa digita", () => {
    for (const [typed, origin] of [
      ["f.exemplo.com", "https://f.exemplo.com"],
      ["192.168.0.10:3000", "http://192.168.0.10:3000"],
      ["localhost:3000", "http://localhost:3000"],
      [" https://F.exemplo.com/transacoes?x#y ", "https://f.exemplo.com"],
      ["[fd00::1]:3000", "http://[fd00::1]:3000"],
      ["8.8.8.8", "https://8.8.8.8"],
    ]) expect(parseAddress(typed)).toBe(origin);
    for (const bad of ["", "  ", "ftp://x", "file:///etc", "javascript:alert(1)", "https://a:b@c.test", null, {}]) expect(() => parseAddress(bad), String(bad)).toThrow("inválido");
  });

  it("sabe o que é rede privada", () => {
    for (const ip of ["10.8.0.7", "127.0.0.1", "172.16.0.1", "172.31.9.9", "192.168.1.1", "100.100.1.1", "::1", "fd12::1", "fe80::1", "::ffff:10.0.0.1"]) expect(isPrivateIp(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "172.32.0.1", "100.128.0.1", "192.169.0.1", "2001:db8::1", "::ffff:8.8.8.8"]) expect(isPrivateIp(ip), ip).toBe(false);
  });

  it("http só na rede privada e depois do aviso", async () => {
    const { choose, link, sent } = setup({ server: null });
    expect((await choose("http://8.8.8.8")).error).toContain("não usa https");
    expect((await choose("http://misto.test")).error).toContain("não usa https");
    expect((await choose("http://nada.test")).error).toContain("Não encontrei");
    expect(sent).toEqual([]); // nem chegou a falar com eles
    expect(await choose("http://casa.lan:3000")).toEqual({ confirm: "http://casa.lan:3000" });
    expect(await choose("http://casa.lan:3000", "sim")).toEqual({ confirm: "http://casa.lan:3000" });
    expect(link.server).toBeNull();
    expect(await choose("http://casa.lan:3000", true)).toEqual({ server: "http://casa.lan:3000" });
    expect(await choose("f.test")).toEqual({ server: HTTPS });
  });
});

describe("compatibilidade", () => {
  it("a rota do servidor e a versão do Connect vêm do mesmo arquivo", async () => {
    process.env.CA_PLANNER_MODE = "server";
    const { body } = await call(about.GET, "/api/about");
    process.env.CA_PLANNER_MODE = "local";
    expect(body).toEqual({ app: "ca-planner", mode: "server", api: expect.any(Number), oldestClient: expect.any(Number) });
    expect(body.oldestClient).toBeLessThanOrEqual(body.api);
  });

  it.each([
    [{ api: 1 }, 2, "servidor é mais antigo"],
    [{ api: 5, oldestClient: 3 }, 2, "aplicativo é mais antigo"],
    [{ api: undefined }, 1, "servidor é mais antigo"],
    [{ app: "outro" }, 1, "não é um CA Planner"],
    [{ mode: "local" }, 1, "sem login"],
  ])("%j com Connect %i: %s", async (server, version, message) => {
    const { choose, get, sent } = setup({ about: server, version, session: "ca_planner_session=s" });
    expect((await choose(HTTPS)).error).toContain(message);
    const r = await get("/api/transactions"); // já configurado, e o servidor mudou
    expect(r.status).toBe(503);
    expect(r.text).toContain(message);
    expect(sent.every((s) => s.url.endsWith("/api/about") && !s.headers.Cookie)).toBe(true); // a sessão não saiu daqui
  });

  it("servidor mais novo que ainda aceita este Connect serve; confere uma vez só", async () => {
    const { get, sent } = setup({ about: { api: 9, oldestClient: 1 } });
    await get("/api/a");
    await get("/api/b");
    expect(sent.map((s) => new URL(s.url).pathname)).toEqual(["/api/about", "/api/a", "/api/b"]);
  });
});

describe("sessão", () => {
  it("fica com o app: vai em cada pedido, e a página nunca a vê", async () => {
    const t = setup({ answer: () => cookie("__Host-ca_planner_session=abc; Path=/; HttpOnly; Secure") });
    const login = await t.get("/api/auth/login", { method: "POST", body: "{}", headers: { "Content-Type": "application/json", "X-Da-Pagina": "1" } });
    expect(login.headers).toEqual({ "content-type": "application/json" });
    expect(t.state).toMatchObject({ server: HTTPS, session: "__Host-ca_planner_session=abc" });
    t.state.answer = () => cookie("__Host-ca_planner_session=; Path=/; Max-Age=0");
    await t.get("/api/auth/logout", { method: "POST" });
    expect(t.sent.at(-1)!.headers.Cookie).toBe("__Host-ca_planner_session=abc");
    expect(t.sent.at(-2)!.headers).toEqual({ "User-Agent": "teste", "content-type": "application/json" });
    expect(t.sent.at(-1)!.init).toMatchObject({ redirect: "error", credentials: "omit" });
    expect(t.state.session).toBeNull();
  });

  it("trocar de servidor encerra a sessão no antigo e não a leva para o novo", async () => {
    const t = setup({ session: "ca_planner_session=velha" });
    await t.choose("https://novo.test");
    await t.get("/api/transactions");
    const old = t.sent.find((s) => s.url === `${HTTPS}/api/auth/logout`)!;
    expect(old.headers.Cookie).toBe("ca_planner_session=velha");
    expect(t.sent.filter((s) => s.url.startsWith("https://novo.test")).some((s) => s.headers.Cookie)).toBe(false);
    expect(t.state).toMatchObject({ server: "https://novo.test", session: null });
  });

  it("uma resposta atrasada do servidor antigo não vira sessão no novo", async () => {
    let release!: () => void;
    const t = setup({ answer: () => new Promise((r) => (release = () => r(cookie("ca_planner_session=atrasada")))) });
    const slow = t.get("/api/auth/login", { method: "POST" });
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    await t.choose("https://novo.test");
    release();
    await slow;
    expect(t.state.session).toBeNull();
  });

  it("no disco, só cifrada; sem cofre do sistema, só na memória", () => {
    const flip = (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a));
    const vault = { encrypt: (t: string) => flip(Buffer.from(t)), decrypt: (d: Buffer) => flip(d).toString() };
    const dir = mkdtempSync(path.join(tmpdir(), "ca-planner-con-"));
    const all = () => readdirSync(dir).map((f) => readFileSync(path.join(dir, f), "latin1")).join();
    createStore(dir, vault).save({ server: HTTPS, session: "segredo" });
    expect(all()).not.toContain("segredo");
    expect(createStore(dir, vault).load()).toEqual({ server: HTTPS, session: "segredo" });
    expect(createStore(dir, null).load()).toEqual({ server: HTTPS, session: null });
    createStore(dir, null).save({ server: HTTPS, session: "segredo" });
    expect(readdirSync(dir)).toEqual(["connect.json"]);
    expect(createStore(path.join(dir, "nada"), vault).load()).toEqual({ server: null, session: null });
  });
});

describe("pedidos", () => {
  it("leva corpo e busca; traz arquivo com o nome", async () => {
    const t = setup({ answer: async (url, init) => new Response(`${url.search}|${Buffer.from(init.body ?? "").toString()}`, { headers: { "Content-Disposition": 'attachment; filename="a.csv"', "Content-Type": "text/csv" } }) });
    const form = new FormData();
    form.append("files", new File(["conteúdo"], "x.json"));
    const r = await t.get("/api/import?a=1&a=2", { method: "POST", body: form });
    expect(r.text).toMatch(/^\?a=1&a=2\|--.*conteúdo/s);
    expect(r.headers["content-disposition"]).toContain("a.csv");
    expect(t.sent.at(-1)!.headers["content-type"]).toContain("multipart/form-data; boundary=");
  });

  it("sem conexão, explica; quando volta, confere a versão de novo", async () => {
    const t = setup();
    await t.get("/api/a");
    t.state.answer = () => { throw new Error("net::ERR_INTERNET_DISCONNECTED"); };
    expect(await t.get("/api/a")).toMatchObject({ status: 503, text: expect.stringContaining("Sem conexão com f.test") });
    t.state.answer = () => { throw new Error("net::ERR_CERT_AUTHORITY_INVALID"); };
    expect((await t.get("/api/a")).text).toContain("certificado");
    t.state.about = { app: "ca-planner", mode: "server", api: 2, oldestClient: 2 };
    expect((await t.get("/api/a")).text).toContain("Instale a versão nova");
    expect(await setup({ server: null }).get("/api/a")).toMatchObject({ status: 503 });
  });

  it("as páginas não saem da pasta", async () => {
    const root = path.resolve(import.meta.dirname, "../apps/desktop/connect/setup");
    const page = async (p: string) => (await servePage(root, p)).status;
    expect([await page("/"), await page("/setup.js"), await page("/nada")]).toEqual([200, 200, 404]);
    for (const p of ["/../server.cjs", "/..%2fserver.cjs", "/%2e%2e/%2e%2e/main.cjs", "/%", "/a%00.js"]) expect(await page(p), p).toBe(404);
  });
});
