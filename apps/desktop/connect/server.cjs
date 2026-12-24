/**
 * A conversa com o servidor. As telas pedem /api a este app, que repassa o pedido com a
 * sessão. A sessão nunca chega à página: sai da resposta aqui e fica com o processo principal.
 */
const { ConnectError, parseAddress, checkHttp } = require("./address.cjs");

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

/** Só estes cabeçalhos vão para o servidor e só estes voltam para a página. */
const UP = ["content-type", "accept"];
const DOWN = ["content-type", "content-disposition", "cache-control"];

const CERTIFICATE = /ERR_(CERT|SSL)/;

/**
 * @param {{
 *   fetch: typeof fetch, lookup: Function, clientVersion: number, userAgent: string,
 *   store: { load(): { server: string|null, session: string|null }, save(state: { server: string|null, session: string|null }): void },
 * }} deps
 */
function createServerLink({ fetch, lookup, clientVersion, userAgent, store }) {
  let { server, session } = store.load();
  let compatible = null; // a conferência do servidor atual, uma vez por conexão

  const save = () => store.save({ server, session });

  function explain(e, origin) {
    if (e instanceof ConnectError) return e;
    const host = new URL(origin).host;
    if (CERTIFICATE.test(e.message)) return new ConnectError(`O certificado de ${host} não é confiável. Avise quem cuida do servidor.`);
    return new ConnectError(`Sem conexão com ${host}. Confira a internet, a VPN e se o servidor está ligado.`);
  }

  /** Há um CA Planner em `origin`, e ele entende este Connect? */
  async function check(origin) {
    await checkHttp(origin, lookup);
    let resp;
    try {
      resp = await fetch(`${origin}/api/about`, { credentials: "omit", cache: "no-store", redirect: "follow", headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(10_000) });
    } catch (e) {
      throw explain(e, origin);
    }
    if (resp.url && new URL(resp.url).origin !== origin) {
      throw new ConnectError(`Este endereço leva a outro: ${new URL(resp.url).origin}. Se for o certo, digite-o aqui.`);
    }
    const about = await resp.json().catch(() => null);
    if (about?.app !== "ca-planner") {
      if (resp.status >= 500) throw new ConnectError(`${new URL(origin).host} respondeu com erro (${resp.status}). O servidor pode estar iniciando; tente de novo em instantes.`);
      throw new ConnectError("Este endereço respondeu, mas não é um CA Planner compatível com o Connect. Confira o endereço ou peça para atualizar o servidor.");
    }
    if (about.mode !== "server") throw new ConnectError("Este CA Planner está no modo sem login, que só atende a própria máquina.");
    if (!(clientVersion <= about.api)) throw new ConnectError("O servidor é mais antigo que este aplicativo. Peça a quem cuida dele para atualizar o servidor.");
    if (!(clientVersion >= about.oldestClient)) throw new ConnectError("Este aplicativo é mais antigo que o servidor. Instale a versão nova do CA Planner Connect.");
  }

  /** Um pedido /api das telas. */
  async function forward(req) {
    if (!server) return json(503, { error: "Escolha o servidor primeiro." });
    const origin = server;
    const { pathname, search } = new URL(req.url);
    const body = ["GET", "HEAD"].includes(req.method) ? undefined : await req.arrayBuffer();
    try {
      compatible ??= check(origin);
      await compatible;
      const headers = { "User-Agent": userAgent };
      for (const name of UP) if (req.headers.has(name)) headers[name] = req.headers.get(name);
      const sent = session;
      if (sent) headers.Cookie = sent;
      // Um redirecionamento poderia levar a sessão a outro lugar: vira erro.
      const resp = await fetch(origin + pathname + search, { method: req.method, headers, body, credentials: "omit", cache: "no-store", redirect: "error", signal: req.signal });
      // Se trocaram de servidor ou de sessão no meio, esta resposta não decide mais nada.
      if (origin === server && sent === session) keepSession(resp);
      const down = new Headers();
      for (const name of DOWN) if (resp.headers.has(name)) down.set(name, resp.headers.get(name));
      return new Response(resp.body, { status: resp.status, headers: down });
    } catch (e) {
      if (origin === server) compatible = null; // ao voltar, o servidor pode ser outra versão
      return json(503, { error: explain(e, origin).message });
    }
  }

  function keepSession(resp) {
    for (const cookie of resp.headers.getSetCookie()) {
      const pair = cookie.split(";")[0].trim();
      if (!/^(__Host-)?ca_planner_session=/.test(pair)) continue;
      session = pair.endsWith("=") || /;\s*max-age=0/i.test(cookie) ? null : pair;
      save();
    }
  }

  /** Passa a usar outro servidor. Em http, só com `acceptHttp`. */
  async function choose(input, acceptHttp) {
    try {
      const origin = parseAddress(input);
      await check(origin);
      if (origin.startsWith("http:") && acceptHttp !== true) return json(200, { confirm: origin });
      if (origin !== server) {
        // A sessão é do servidor antigo: encerra lá, se ele responder, e nunca vai para o novo.
        if (server && session) {
          fetch(`${server}/api/auth/logout`, { method: "POST", credentials: "omit", redirect: "error", headers: { Cookie: session, "User-Agent": userAgent }, signal: AbortSignal.timeout(5_000) }).catch(() => {});
        }
        server = origin;
        session = null;
        save();
      }
      compatible = Promise.resolve();
      return json(200, { server });
    } catch (e) {
      return json(400, { error: e instanceof ConnectError ? e.message : "Não foi possível conferir o servidor." });
    }
  }

  return { forward, choose, get server() { return server; } };
}

module.exports = { createServerLink, json };
