import path from "node:path";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const API = "http://127.0.0.1:3001";

export default function config(phase: string): NextConfig {
  const common: NextConfig = {
    outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
    transpilePackages: ["@ca-planner/core"],
  };

  // Em produção a interface são só arquivos estáticos (out/), servidos pela API.
  if (phase !== PHASE_DEVELOPMENT_SERVER) return { ...common, output: "export" };

  // Em desenvolvimento há dois servidores; este repassa /api para o outro.
  return {
    ...common,
    rewrites: async () => [{ source: "/api/:path*", destination: `${API}/api/:path*` }],
    redirects: async () => [
      { source: "/categorias", destination: "/configuracoes/categorias", permanent: false },
      { source: "/conexoes", destination: "/configuracoes/conexoes", permanent: false },
    ],
    experimental: { proxyTimeout: 300_000 }, // sincronizar pode passar dos 30 s do padrão
  };
}
