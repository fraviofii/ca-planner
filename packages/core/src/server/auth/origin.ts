/** De onde o pedido pode vir. O cookie sozinho não basta: outro site também envia formulários. */
import { publicUrl } from "../mode";

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

const hosts = (req: Request) => [req.headers.get("host"), req.headers.get("x-forwarded-host")].filter((h): h is string => Boolean(h));

/** Sem login, só a própria máquina — inclusive contra um site que aponte seu domínio para cá. */
export function isLoopbackRequest(req: Request): boolean {
  return hosts(req).every((h) => LOOPBACK.test(h));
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
