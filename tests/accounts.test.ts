/** Links de uso único, a própria conta e a administração dos usuários. */
import { beforeEach, describe, expect, it } from "vitest";
import * as me from "@test-api/auth/me/route";
import * as link from "@test-api/auth/link/route";
import * as check from "@test-api/auth/link/check/route";
import * as password from "@test-api/auth/password/route";
import * as sessions from "@test-api/auth/sessions/route";
import * as users from "@test-api/admin/users/route";
import * as oneUser from "@test-api/admin/users/[id]/route";
import * as userLink from "@test-api/admin/users/[id]/link/route";
import * as categories from "@test-api/categories/route";
import { announceSetup } from "@/setup-link";
import { prisma } from "@test-server/prisma";
import { freshServer, GOOD, OTHER, browser, send, addUser, signIn, whoAmI, later, HOUR } from "./auth-helpers";

beforeEach(freshServer);

describe("links", () => {
  const setup = async () => {
    const lines: string[] = [];
    await announceSetup((l) => lines.push(l));
    return lines.join("").match(/(\S+)\/definir-senha#(\S+)/);
  };

  it("o primeiro início dá um link que cria o administrador, uma vez só", async () => {
    process.env.PUBLIC_URL = "https://f.test/";
    const first = (await setup())!;
    expect(first[1]).toBe("https://f.test");
    const token = (await setup())![2]; // reiniciou: vale só o último
    delete process.env.PUBLIC_URL;
    expect((await send(browser(), check.POST, "POST", { token: first[2] })).status).toBe(410);
    expect((await send(browser(), check.POST, "POST", { token })).body).toEqual({ purpose: "SETUP", name: null, email: null });

    const bad = await send(browser(), link.POST, "POST", { token, name: "Ana", email: "ana@x.test", password: "curta" });
    expect(bad.status).toBe(400); // o erro não gasta o link
    const b = browser();
    expect((await send(b, link.POST, "POST", { token, name: "Ana", email: "Ana@x.test", password: GOOD })).status).toBe(200);
    expect((await send(b, me.GET, "GET")).body.user).toMatchObject({ name: "Ana", email: "ana@x.test", role: "ADMIN" });
    expect((await send(browser(), link.POST, "POST", { token, name: "Eva", email: "eva@x.test", password: GOOD })).status).toBe(410);
    expect(await setup()).toBeNull();
  });

  it("não anuncia nada no modo local e recusa PUBLIC_URL torto", async () => {
    process.env.PUBLIC_URL = "f.test";
    await expect(setup()).rejects.toThrow("PUBLIC_URL");
    process.env.CA_PLANNER_MODE = "local";
    expect(await setup()).toBeNull();
  });

  it("convite: 72 horas, uma vez, e a pessoa começa com as categorias iniciais só dela", async () => {
    await addUser("chefe", "ADMIN");
    const { b } = await signIn("chefe");
    const invited = await send(b, users.POST, "POST", { name: "Ana", email: "ana@x.test" });
    expect(invited.status).toBe(201);
    expect((await send(b, users.GET, "GET")).body.users.map((u: any) => [u.name, u.status])).toEqual([["Ana", "INVITED"], ["chefe", "ACTIVE"]]);
    const { token } = invited.body;

    later(71 * HOUR);
    // Dois cliques ao mesmo tempo: só um vale.
    const [x, y] = [browser(), browser()];
    const both = await Promise.all([x, y].map((w) => send(w, link.POST, "POST", { token, password: GOOD })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 410]);
    const ana = both[0]!.status === 200 ? x : y;
    expect(await whoAmI(ana)).toBe(invited.body.id);
    const { groups } = (await send(ana, categories.GET, "GET")).body;
    expect(groups).toHaveLength(11);
    expect(groups[0]).toMatchObject({ name: "Moradia", categories: expect.arrayContaining([expect.objectContaining({ name: "Energia", count: 0 })]) });
    expect((await send(b, categories.GET, "GET")).body.groups).toEqual([]);
  });

  it("vencido, trocado por outro ou inventado não serve", async () => {
    await addUser("chefe", "ADMIN");
    await addUser("ana");
    const { b } = await signIn("chefe");
    const issue = async () => (await send(b, userLink.POST, "POST", { current: GOOD }, { id: "ana" })).body;
    const first = await issue();
    const second = await issue();
    expect(second.purpose).toBe("RESET");
    const use = async (token: unknown) => (await send(browser(), link.POST, "POST", { token, password: OTHER })).status;
    expect(await use(first.token)).toBe(410);
    for (const token of ["inventado", "", null, 5, { not: "" }]) expect(await use(token)).toBe(410);
    later(61 * 60_000);
    expect(await use(second.token)).toBe(410);
    expect((await signIn("ana")).status).toBe(200);
  });

  it("trocar a senha pelo link encerra as sessões e a senha antiga", async () => {
    await addUser("chefe", "ADMIN");
    await addUser("ana");
    const ana = await signIn("ana");
    const { b } = await signIn("chefe");
    const { token } = (await send(b, userLink.POST, "POST", { current: GOOD }, { id: "ana" })).body;
    expect((await send(browser(), check.POST, "POST", { token })).body).toEqual({ purpose: "RESET", name: "ana", email: "ana@x.test" });
    expect((await send(browser(), link.POST, "POST", { token, password: OTHER })).status).toBe(200);
    expect(await whoAmI(ana.b)).toBeNull();
    expect((await signIn("ana")).status).toBe(401);
    expect((await signIn("ana", OTHER)).status).toBe(200);
  });
});

it("link de senha exige a senha do administrador; convite não", async () => {
  await addUser("chefe", "ADMIN");
  await addUser("ana");
  await prisma.user.create({ data: { id: "nova", name: "nova", email: "nova@x.test" } });
  const { b } = await signIn("chefe");
  const ask = (id: string, body?: unknown) => send(b, userLink.POST, "POST", body, { id });
  expect((await ask("ana")).status).toBe(400);
  expect((await ask("ana", { current: "errada" })).status).toBe(403);
  expect(await prisma.passwordToken.count()).toBe(0);
  expect((await ask("ana", { current: GOOD })).body.purpose).toBe("RESET");
  expect((await ask("nova")).body.purpose).toBe("INVITE");
});

describe("minha conta", () => {
  it("troca a senha com a atual; as outras sessões acabam, esta continua", async () => {
    await addUser("ana");
    const here = (await signIn("ana")).b;
    const there = (await signIn("ana")).b;
    const change = (current: string, next: unknown) => send(here, password.PUT, "PUT", { current, password: next });
    expect((await change("errada", OTHER)).status).toBe(403);
    for (const weak of ["curta", "aaaaaaaaaaaaaaa", "x".repeat(201), undefined, 123456789012]) expect((await change(GOOD, weak)).status).toBe(400);
    expect((await change(GOOD, OTHER)).status).toBe(200);
    expect([await whoAmI(here), await whoAmI(there)]).toEqual(["ana", null]);
  });

  it("vê e encerra só as próprias sessões", async () => {
    await addUser("ana");
    await addUser("beto");
    const [a1, a2, beto] = [(await signIn("ana")).b, (await signIn("ana")).b, (await signIn("beto")).b];
    const list = (await send(a1, sessions.GET, "GET")).body.sessions;
    expect(list).toHaveLength(2);
    expect(list.filter((s: any) => s.current)).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain("tokenHash");
    const [theirs] = (await send(beto, sessions.GET, "GET")).body.sessions;
    expect((await send(a1, sessions.DELETE, "DELETE", undefined, { query: `?id=${theirs.id}` })).status).toBe(404);
    expect((await send(a1, sessions.DELETE, "DELETE", undefined, { query: "?id=" })).status).toBe(404); // vazio não é "todas"
    expect((await send(a1, sessions.DELETE, "DELETE")).body).toEqual({ ended: 1 });
    expect([await whoAmI(a1), await whoAmI(a2), await whoAmI(beto)]).toEqual(["ana", null, "beto"]);
  });
});

describe("administração", () => {
  it("usuário comum não entra, e o rebaixado perde o acesso na hora", async () => {
    await addUser("chefe", "ADMIN");
    await addUser("outra", "ADMIN");
    await addUser("ana");
    const ana = (await signIn("ana")).b;
    const outra = (await signIn("outra")).b;
    const chefe = (await signIn("chefe")).b;
    expect((await send(ana, users.GET, "GET")).status).toBe(403);
    expect((await send(ana, users.POST, "POST", { name: "x", email: "x@x.test", role: "ADMIN" })).status).toBe(403);
    expect((await send(ana, oneUser.PATCH, "PATCH", { role: "ADMIN" }, { id: "ana" })).status).toBe(403);
    expect((await send(ana, userLink.POST, "POST", undefined, { id: "chefe" })).status).toBe(403);
    expect((await send(ana, oneUser.DELETE, "DELETE", { confirmEmail: "chefe@x.test" }, { id: "chefe" })).status).toBe(403);
    expect((await send(chefe, oneUser.PATCH, "PATCH", { role: "USER" }, { id: "outra" })).status).toBe(200);
    expect((await send(outra, users.GET, "GET")).status).toBe(403);
  });

  it("a lista não traz senha nem finanças, e esconde o usuário local", async () => {
    await addUser("chefe", "ADMIN");
    await prisma.user.create({ data: { id: "local", name: "Usuário local" } });
    const { b } = await signIn("chefe");
    const list = (await send(b, users.GET, "GET")).body.users;
    expect(list).toHaveLength(1);
    expect(Object.keys(list[0]).sort()).toEqual(["email", "id", "lastSeenAt", "name", "role", "status"]);
    for (const r of [await send(b, userLink.POST, "POST", undefined, { id: "local" }), await send(b, oneUser.PATCH, "PATCH", { role: "ADMIN" }, { id: "local" })]) expect(r.status).toBe(404);
  });

  it("desativar tira a pessoa na hora e cancela os links; reativar devolve o acesso", async () => {
    await addUser("chefe", "ADMIN");
    await addUser("ana");
    const ana = (await signIn("ana")).b;
    const { b } = await signIn("chefe");
    const { token } = (await send(b, userLink.POST, "POST", { current: GOOD }, { id: "ana" })).body;
    expect((await send(b, oneUser.PATCH, "PATCH", { disabled: true }, { id: "ana" })).status).toBe(200);
    expect(await whoAmI(ana)).toBeNull();
    expect((await send(browser(), link.POST, "POST", { token, password: OTHER })).status).toBe(410);
    expect((await send(b, userLink.POST, "POST", { current: GOOD }, { id: "ana" })).status).toBe(409);
    await send(b, oneUser.PATCH, "PATCH", { disabled: false }, { id: "ana" });
    expect(await whoAmI(ana)).toBeNull(); // precisa entrar de novo
    expect((await signIn("ana")).status).toBe(200);
  });

  it("o único administrador ativo não pode ser rebaixado, desativado nem apagado", async () => {
    await addUser("chefe", "ADMIN");
    await prisma.user.create({ data: { id: "conv", name: "conv", email: "conv@x.test", role: "ADMIN" } }); // convidado não conta
    const { b } = await signIn("chefe");
    expect((await send(b, oneUser.PATCH, "PATCH", { role: "USER" }, { id: "chefe" })).status).toBe(409);
    expect((await send(b, oneUser.PATCH, "PATCH", { disabled: true }, { id: "chefe" })).status).toBe(409);
    expect((await send(b, oneUser.DELETE, "DELETE", { confirmEmail: "chefe@x.test" }, { id: "chefe" })).status).toBe(409);
  });

  it("dois administradores que se rebaixam ao mesmo tempo não deixam o servidor sem nenhum", async () => {
    await addUser("a1", "ADMIN");
    await addUser("a2", "ADMIN");
    const [b1, b2] = [(await signIn("a1")).b, (await signIn("a2")).b];
    const r = await Promise.all([send(b1, oneUser.PATCH, "PATCH", { role: "USER" }, { id: "a2" }), send(b2, oneUser.PATCH, "PATCH", { role: "USER" }, { id: "a1" })]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await prisma.user.count({ where: { role: "ADMIN" } })).toBe(1);
  });

  it("apagar exige o e-mail e leva só os dados daquela pessoa", async () => {
    await addUser("chefe", "ADMIN");
    const { b } = await signIn("chefe");
    const ana = (await send(b, users.POST, "POST", { name: "Ana", email: "ana@x.test" })).body.id;
    await send(b, users.POST, "POST", { name: "Beto", email: "beto@x.test" });
    expect((await send(b, users.POST, "POST", { name: "Ana 2", email: "ANA@x.test" })).status).toBe(409);
    expect((await send(b, oneUser.DELETE, "DELETE", {}, { id: ana })).status).toBe(400);
    expect(await prisma.category.count()).toBe(70);
    expect((await send(b, oneUser.DELETE, "DELETE", { confirmEmail: "ana@x.test" }, { id: ana })).status).toBe(200);
    expect(await prisma.category.count()).toBe(35);
    expect((await send(b, oneUser.DELETE, "DELETE", { confirmEmail: "x" }, { id: "nada" })).status).toBe(404);
  });
});
