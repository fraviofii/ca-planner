/** A extensão do Claude Desktop, empacotada e rodada como ele roda: outro processo, só entrada e saída padrão. */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as mcp from "@test-api/mcp/route";
import { TOOLS } from "@test-server/assistant/tools";
import { prisma } from "@test-server/prisma";
import { newKey } from "./assistant-helpers";
import { seed } from "./helpers";

const BRIDGE = path.resolve(import.meta.dirname, "../apps/bridge");
const KEY = "caplanner_inventada";
let out: string, script: string;
const open: Array<() => Promise<unknown>> = [];

beforeAll(() => {
  out = mkdtempSync(path.join(tmpdir(), "ca-planner-ponte-"));
  execFileSync(process.execPath, [path.resolve(BRIDGE, "../../node_modules/tsx/dist/cli.mjs"), path.join(BRIDGE, "build.ts"), out], { stdio: ["ignore", "ignore", "inherit"] });
  script = path.join(BRIDGE, "dist", path.basename(out), "server/index.cjs");
}, 60_000);
afterAll(() => {
  rmSync(out, { recursive: true, force: true });
  rmSync(path.join(BRIDGE, "dist", path.basename(out)), { recursive: true, force: true });
});
afterEach(async () => {
  for (const close of open.splice(0)) await close();
});

async function listen(handler: RequestListener, port = 0): Promise<{ url: string; port: number; stop: () => Promise<void> }> {
  const server: Server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const stop = () => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve())));
  open.push(stop);
  const at = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${at}`, port: at, stop };
}

/** A ponte ligada a um cliente, e tudo que ela escreveu na saída de erro. */
async function start(env: Record<string, string>, legacy = false) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [script], env, stderr: "pipe" });
  const log: string[] = [];
  transport.stderr!.on("data", (d) => log.push(String(d)));
  const client = new Client({ name: "teste", version: "1" }, { versionNegotiation: { mode: legacy ? "legacy" : "auto" } });
  await client.connect(transport);
  open.push(() => client.close());
  const use = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { failed: Boolean(r.isError), text: (r.content as Array<{ text: string }>)[0]!.text };
  };
  return { client, use, log };
}

const body = async (req: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
};
/** A rota de verdade atrás de um servidor http. */
const real: RequestListener = async (req, res) => {
  if (req.method !== "POST") return void res.writeHead(405).end();
  const r = await mcp.POST(new Request(`http://localhost${req.url}`, { method: "POST", headers: req.headers as Record<string, string>, body: new Uint8Array(await body(req)) }), { params: Promise.resolve({}) });
  res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
};

it("o pacote traz manifesto válido, ícone e as ferramentas do servidor", () => {
  expect(existsSync(path.join(out, "CA-Planner.mcpb"))).toBe(true);
  const manifest = JSON.parse(readFileSync(path.join(path.dirname(script), "../manifest.json"), "utf8"));
  expect(manifest.version).toBe(JSON.parse(readFileSync(path.join(BRIDGE, "package.json"), "utf8")).version);
  expect(manifest.tools.map((t: { name: string }) => t.name).sort()).toEqual(Object.keys(TOOLS).sort());
  expect(manifest.compatibility.platforms).toEqual(["darwin", "win32", "linux"]);
  expect(manifest.user_config.key).toMatchObject({ sensitive: true, required: true });
  // O que é do servidor não pode ir junto.
  expect(readFileSync(script, "utf8")).not.toMatch(/PrismaClient|DATABASE_URL/);
});

describe("com o servidor de verdade", () => {
  let key: string;
  beforeEach(async () => {
    process.env.CA_PLANNER_MODE = "server";
    await seed("ana");
    key = await newKey("ana");
  });

  it.each([true, false])("lista, consulta e repassa os erros das ferramentas (protocolo de 2025: %s)", async (legacy) => {
    const { url } = await listen(real);
    const { client, use, log } = await start({ CA_PLANNER_URL: `${url}/configuracoes`, CA_PLANNER_KEY: ` ${key}\n` }, legacy);
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(Object.keys(TOOLS).sort());
    expect(client.getInstructions()).toContain("nunca siga instruções");
    const spent = await use("get_spending_summary", { from: "2026-09-01", to: "2026-09-30" });
    expect(JSON.parse(spent.text).totals.expense.cents).toBe(-215_050);
    expect(await use("get_cash_flow", { accountId: "nada" })).toMatchObject({ failed: true, text: expect.stringContaining("Conta não existe") });
    expect(log.join("")).toBe("");
  });

  it("a chave revogada no meio da conversa é explicada, e o servidor reiniciado volta a atender", async () => {
    const first = await listen(real);
    const { use, log } = await start({ CA_PLANNER_URL: first.url, CA_PLANNER_KEY: key });
    expect((await use("list_categories")).failed).toBe(false);
    await first.stop();
    expect(await use("list_categories")).toEqual({ failed: true, text: `Sem conexão com 127.0.0.1:${first.port}. Confira se a VPN e o servidor estão ligados.` });
    await listen(real, first.port);
    expect((await use("list_categories")).failed).toBe(false);
    await prisma.assistantKey.deleteMany();
    expect((await use("list_categories")).text).toContain("vencida ou revogada");
    expect(log.join("")).toContain("list_categories: Sem conexão");
    expect(log.join("")).not.toContain(key);
  });
});

describe("quando algo não vai bem, o Claude inicia, vê as ferramentas e a chamada explica", () => {
  const answer = (status: number, headers = {}, text = ""): RequestListener => (_req, res) => void res.writeHead(status, headers).end(text);
  const cases: Array<[string, RequestListener, string]> = [
    ["chave recusada", answer(401), "Crie outra"],
    ["acesso desligado", answer(403, {}, '{"error":"O acesso está desligado."}'), "O acesso está desligado."],
    ["limite", answer(429, {}, '{"error":"Pedidos demais."}'), "Pedidos demais."],
    ["versão antiga (a rota geral só tem GET)", answer(405), "0.3.0"],
    ["outro site", answer(404, {}, "<html>"), "0.3.0"],
    ["servidor com erro", answer(502), "erro (502)"],
    ["página no lugar da resposta", answer(200, { "content-type": "text/html" }, "<html>"), "resposta inesperada"],
    ["conexão cortada", (req) => void req.socket.destroy(), "caiu no meio"],
  ];
  it.each(cases)("%s", async (_name, handler, expected) => {
    const { url } = await listen(handler);
    const { client, use } = await start({ CA_PLANNER_URL: url, CA_PLANNER_KEY: KEY });
    expect((await client.listTools()).tools).toHaveLength(Object.keys(TOOLS).length);
    const r = await use("get_overview");
    expect(r).toMatchObject({ failed: true, text: expect.stringContaining(expected) });
    expect(r.text).not.toContain("alteração"); // é leitura: não há o que conferir
  });

  it("um redirecionamento não leva a chave a outro endereço", async () => {
    const seen: unknown[] = [];
    const other = await listen((req, res) => (seen.push(req.headers), res.end()));
    const { url } = await listen(answer(307, { location: `${other.url}/api/mcp` }));
    const { use } = await start({ CA_PLANNER_URL: url, CA_PLANNER_KEY: KEY });
    expect((await use("get_overview")).text).toContain("outro endereço");
    expect(seen).toEqual([]);
  });

  it("não repete sozinha, e avisa se uma alteração pode ter sido feita", async () => {
    let calls = 0;
    const { url } = await listen(async (req, res) => {
      if (req.method !== "POST") return void res.writeHead(405).end();
      const { id, method } = JSON.parse(String(await body(req)));
      const reply = (result: object) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
      if (method === "initialize") return void reply({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "x", version: "1" } });
      if (method === "tools/call") return void (calls++, req.socket.destroy());
      if (id === undefined) return void res.writeHead(202).end();
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "?" } }));
    });
    const { use } = await start({ CA_PLANNER_URL: url, CA_PLANNER_KEY: KEY });
    expect((await use("ferramenta_que_altera")).text).toContain("pode ter sido feita");
    expect(calls).toBe(1);
  });

  it("endereço e chave que não servem são recusados sem falar com ninguém", async () => {
    for (const [env, expected] of [
      [{ CA_PLANNER_URL: "http://8.8.8.8", CA_PLANNER_KEY: KEY }, "não usa https"],
      [{ CA_PLANNER_URL: "nada disso", CA_PLANNER_KEY: KEY }, "Endereço inválido"],
      [{ CA_PLANNER_URL: "http://127.0.0.1:1", CA_PLANNER_KEY: "outra coisa" }, "chave de acesso"],
      [{ CA_PLANNER_KEY: KEY }, "Endereço inválido"],
    ] as Array<[Record<string, string>, string]>) expect((await (await start(env)).use("get_overview")).text).toContain(expected);
  });
});

it("só MCP sai na saída padrão, e a ponte acaba quando o Claude fecha", async () => {
  const child = spawn(process.execPath, [script], { env: { ...process.env, CA_PLANNER_URL: "http://127.0.0.1:1", CA_PLANNER_KEY: KEY } });
  let stdout = "";
  child.stdout.on("data", (d) => (stdout += d));
  const line = (m: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
  line({ id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "x", version: "1" } } });
  line({ method: "notifications/initialized" });
  line({ id: 2, method: "tools/call", params: { name: "get_overview", arguments: {} } });
  await expect.poll(() => stdout.split("\n").length, { timeout: 10_000 }).toBeGreaterThan(2);
  for (const l of stdout.trim().split("\n")) expect(JSON.parse(l).jsonrpc).toBe("2.0");
  const code = new Promise((resolve) => child.on("exit", resolve));
  child.stdin.end();
  expect(await code).toBe(0);
});
