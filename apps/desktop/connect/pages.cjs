/** As páginas que vieram com o app: as telas do CA Planner e a de escolher o servidor. */
const { readFile } = require("node:fs/promises");
const path = require("node:path");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

async function servePage(root, pathname) {
  let name = "404";
  try {
    name = decodeURIComponent(pathname).replace(/^\/+|\/+$/g, "") || "index";
  } catch {
    /* "%" solto */
  }
  const read = async (relative) => {
    const file = path.resolve(root, relative);
    if (relative.includes("\0") || !file.startsWith(path.resolve(root) + path.sep)) return null; // nada fora da pasta
    const body = await readFile(file).catch(() => null);
    return body && { body, type: TYPES[path.extname(file)] ?? "application/octet-stream" };
  };
  const page = name === "404" ? null : await read(path.extname(name) ? name : `${name}.html`);
  const found = page ?? (await read("404.html")) ?? { body: "Página não encontrada.", type: TYPES[".txt"] };
  return new Response(found.body, {
    status: page ? 200 : 404,
    headers: { "Content-Type": found.type, "Content-Security-Policy": CSP, "X-Content-Type-Options": "nosniff" },
  });
}

module.exports = { servePage };
