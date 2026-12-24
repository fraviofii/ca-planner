import { serveWeb } from "@/serve-web";

export const dynamic = "force-dynamic";

/** Tudo que não é uma rota de /api: os arquivos da interface. */
export async function GET(req: Request) {
  return serveWeb(new URL(req.url).pathname);
}
