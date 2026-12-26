/**
 * O lado do servidor CA Planner: uma conexão, aberta no primeiro uso, e erros que a pessoa
 * entende. A chave só vai ao endereço configurado; um redirecionamento vira erro.
 */
import { lookup } from "node:dns/promises";
import { Client, StreamableHTTPClientTransport, type CallToolResult, type Tool } from "@modelcontextprotocol/client";
import { checkHttp, ConnectError, parseAddress } from "../../desktop/connect/address.cjs";

/** Um problema com mensagem para a pessoa. `unsent`: com certeza nada chegou ao servidor. */
export class BridgeError extends Error {
  constructor(message: string, public unsent = true) {
    super(message);
  }
}

const NEVER_CONNECTED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);
const CERTIFICATE = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|ERR_SSL/;

function* causes(e: unknown): Generator<Record<string, unknown>> {
  for (let at = e, depth = 0; at && typeof at === "object" && depth < 8; at = (at as { cause?: unknown }).cause, depth++) {
    yield at as Record<string, unknown>;
    // Um nome com IPv4 e IPv6 falha com os dois erros juntos.
    if (Array.isArray((at as { errors?: unknown }).errors)) yield* (at as { errors: Array<Record<string, unknown>> }).errors;
  }
}

function networkError(e: unknown, host: string): BridgeError {
  const codes = [...causes(e)].map((c) => String(c.code ?? ""));
  if (codes.some((c) => CERTIFICATE.test(c))) return new BridgeError(`O certificado de ${host} não é confiável. Avise quem cuida do servidor.`);
  const unsent = codes.some((c) => NEVER_CONNECTED.has(c));
  return new BridgeError(unsent ? `Sem conexão com ${host}. Confira se a VPN e o servidor estão ligados.` : `A conexão com ${host} caiu no meio do pedido.`, unsent);
}

/** Recusas do servidor. A mensagem dele, quando há, já diz o que fazer. */
async function refusal(resp: Response, method: string): Promise<BridgeError | null> {
  const { status } = resp;
  if (status >= 300 && status < 400) return new BridgeError("O servidor mandou para outro endereço, e a chave não vai junto. Confira o endereço na configuração da extensão.");
  if (status === 404 || (status === 405 && method === "POST")) return new BridgeError("Este servidor não atende assistentes de IA. Confira o endereço, ou atualize o CA Planner para a versão 0.3.0 ou mais nova.");
  if (status >= 500) return new BridgeError(`O servidor respondeu com erro (${status}). Ele pode estar iniciando; tente de novo em instantes.`, false);
  if (![401, 403, 429].includes(status)) return null;
  const said = ((await resp.json().catch(() => null)) as { error?: unknown } | null)?.error;
  if (typeof said === "string" && said) return new BridgeError(said.slice(0, 300));
  return new BridgeError(status === 401 ? "Chave inválida, vencida ou revogada. Crie outra em Configurações › Assistentes de IA." : `O servidor recusou o pedido (${status}).`);
}

export interface Remote {
  listTools(): Promise<Tool[]>;
  callTool(name: string, args: Record<string, unknown> | undefined): Promise<CallToolResult>;
}

export function createRemote(settings: { url?: string; key?: string }, version: string): Remote {
  let connection: Promise<Client> | null = null;

  async function open(): Promise<Client> {
    const key = settings.key?.trim() ?? "";
    if (!/^caplanner_[\w-]+$/.test(key)) throw new BridgeError("A chave de acesso está faltando ou incompleta. Copie-a do CA Planner para a configuração da extensão.");
    let origin: string;
    try {
      origin = parseAddress(settings.url);
      await checkHttp(origin, lookup);
    } catch (e) {
      throw e instanceof ConnectError ? new BridgeError(e.message) : e;
    }
    const { host } = new URL(origin);
    const send = async (url: string | URL | Request, init?: RequestInit) => {
      let resp: Response;
      try {
        resp = await fetch(url, { ...init, redirect: "manual" });
      } catch (e) {
        throw networkError(e, host);
      }
      const refused = await refusal(resp, init?.method ?? "GET");
      if (refused) throw refused;
      return resp;
    };
    const client = new Client({ name: "ca-planner-bridge", version }, { versionNegotiation: { mode: "auto" } });
    await client.connect(new StreamableHTTPClientTransport(new URL("/api/mcp", origin), { fetch: send, requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
    return client;
  }

  /** Depois de qualquer falha a conexão é refeita: o servidor pode ter voltado em outra versão. */
  async function use<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const mine = (connection ??= open());
    try {
      return await fn(await mine);
    } catch (e) {
      if (connection === mine) connection = null;
      mine.then((c) => c.close()).catch(() => {});
      for (const cause of causes(e)) if (cause instanceof BridgeError) throw cause;
      throw e;
    }
  }

  return {
    listTools: () => use(async (c) => (await c.listTools()).tools),
    callTool: (name, args) => use((c) => c.callTool({ name, arguments: args })) as Promise<CallToolResult>,
  };
}
