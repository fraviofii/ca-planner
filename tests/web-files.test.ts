/** A API entregando a interface: páginas, cache, endereços antigos e nada fora da pasta. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, expect, it } from "vitest";
import { serveWeb } from "@test-web-files";

beforeAll(() => {
  const base = mkdtempSync(path.join(tmpdir(), "ca-planner-web-"));
  const web = path.join(base, "web");
  mkdirSync(path.join(web, "configuracoes"), { recursive: true });
  mkdirSync(path.join(web, "_next/static"), { recursive: true });
  writeFileSync(path.join(base, "segredo.html"), "segredo");
  writeFileSync(path.join(web, "index.html"), "inicio");
  writeFileSync(path.join(web, "404.html"), "nao achei");
  writeFileSync(path.join(web, "configuracoes/categorias.html"), "categorias");
  writeFileSync(path.join(web, "_next/static/a.js"), "js");
  process.env.CA_PLANNER_WEB_DIR = web;
});

it("entrega páginas e scripts", async () => {
  expect(await (await serveWeb("/")).text()).toBe("inicio");
  expect(await (await serveWeb("/configuracoes/categorias/")).text()).toBe("categorias");
  const js = await serveWeb("/_next/static/a.js");
  expect(js.headers.get("cache-control")).toContain("immutable");
  expect((await serveWeb("/")).headers.get("cache-control")).toBe("no-cache");
});

it("redireciona os endereços antigos e separa /api das páginas", async () => {
  expect((await serveWeb("/categorias")).headers.get("location")).toBe("/configuracoes/categorias");
  const api = await serveWeb("/api/nada");
  expect([api.status, await api.json()]).toEqual([404, { error: "Rota não existe." }]);
  const page = await serveWeb("/nada");
  expect([page.status, await page.text()]).toEqual([404, "nao achei"]);
});

it.each(["/../segredo", "/..%2fsegredo", "/%2e%2e/segredo.html", "/%", "/%00"])("não sai da pasta: %s", async (p) => {
  const r = await serveWeb(p);
  expect([r.status, await r.text()]).toEqual([404, "nao achei"]);
});

it("a interface não importa código de servidor", () => {
  const dir = path.resolve(import.meta.dirname, "../apps/web/src");
  const bad = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f))
    .filter((f) => /@ca-planner\/core\/server\//.test(readFileSync(path.join(dir, f), "utf8")));
  expect(bad).toEqual([]);
});
