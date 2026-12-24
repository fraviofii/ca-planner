/**
 * Serve a interface (o export estático de apps/web) no mesmo endereço da API.
 *
 * Não dá para usar o public/ do Next: ele recusa uma pasta `_next` lá dentro, que é
 * justamente onde o export põe os scripts. A pasta vem de CA_PLANNER_WEB_DIR.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

/** Categorias e conexões viraram subitens de Configurações; os endereços antigos seguem valendo. */
const MOVED: Record<string, string> = {
  "/categorias": "/configuracoes/categorias",
  "/conexoes": "/configuracoes/conexoes",
};

export async function serveWeb(pathname: string): Promise<Response> {
  if (pathname === "/api" || pathname.startsWith("/api/")) return Response.json({ error: "Rota não existe." }, { status: 404 });

  const moved = MOVED[pathname];
  if (moved) return new Response(null, { status: 307, headers: { Location: moved } });

  const dir = process.env.CA_PLANNER_WEB_DIR;
  if (!dir) return new Response("Interface não configurada (CA_PLANNER_WEB_DIR).", { status: 503 });
  const root = path.resolve(dir);

  let relative = ""; // vazio = endereço malformado
  try {
    relative = decodeURIComponent(pathname).replace(/^\/+|\/+$/g, "") || "index";
  } catch {
    /* "%" solto: cai na página de erro */
  }
  // "/transacoes" é transacoes.html; os scripts já vêm com extensão.
  const file = relative && relative !== "404" ? await load(root, path.extname(relative) ? relative : `${relative}.html`) : null;
  if (file) {
    return new Response(file.body, {
      headers: {
        "Content-Type": TYPES[path.extname(file.name)] ?? "application/octet-stream",
        // O nome dos arquivos de _next/static muda com o conteúdo; o das páginas, não.
        "Cache-Control": relative.startsWith("_next/static/") ? "public, max-age=31536000, immutable" : "no-cache",
      },
    });
  }
  const notFound = await load(root, "404.html");
  return new Response(notFound?.body ?? "Página não encontrada.", { status: 404, headers: { "Content-Type": TYPES[".html"] } });
}

async function load(root: string, name: string) {
  const file = path.resolve(root, name);
  if (name.includes("\0") || !file.startsWith(root + path.sep)) return null; // nada fora da pasta
  try {
    return { name: file, body: new Uint8Array(await readFile(file)) };
  } catch {
    return null;
  }
}
