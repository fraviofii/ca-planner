/** De onde o pedido pode vir. O cookie sozinho não basta: outro site também envia formulários. */
import { publicUrl } from "../mode";
import { hashToken } from "./tokens";

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

const hosts = (req: Request) => [req.headers.get("host"), req.headers.get("x-forwarded-host")].filter((h): h is string => Boolean(h));

/**
 * O app de desktop sorteia um segredo a cada abertura e só a janela dele o envia: assim
 * outra conta deste mesmo computador, que também alcança 127.0.0.1, não lê os dados.
 */
function hasLocalToken(req: Request): boolean {
  const expected = process.env.CA_PLANNER_LOCAL_TOKEN;
  return !expected || hashToken(req.headers.get("x-ca-planner-local") ?? "") === hashToken(expected);
}

/** Sem login, só a própria máquina — inclusive contra um site que aponte seu domínio para cá. */
export function isLoopbackRequest(req: Request): boolean {
  const all = hosts(req);
  return all.length > 0 && all.every((h) => LOOPBACK.test(h)) && hasLocalToken(req);
}

/** Leituras passam; o que altera precisa vir das nossas páginas (ou de fora de um navegador). */
export function isSameOrigin(req: Request): boolean {
  if (req.method === "GET" || req.method === "HEAD") return true;
  const origin = req.headers.get("origin");
  if (origin === null) return true;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return false; // "null": página isolada ou arquivo local
  }
  const configured = publicUrl();
  if (configured) return new URL(configured).origin === origin || (process.env.NODE_ENV !== "production" && hosts(req).includes(host));
  return hosts(req).includes(host);
}
