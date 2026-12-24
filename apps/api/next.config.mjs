import { ROOT } from "../../scripts/env.mjs"; // em desenvolvimento, é quem carrega o .env da raiz

/** @type {import("next").NextConfig} */
export default {
  // O app de desktop empacotado roda este servidor sozinho, sem node_modules ao lado:
  // "standalone" junta o servidor e só as dependências que ele realmente usa.
  output: "standalone",
  outputFileTracingRoot: ROOT,
  transpilePackages: ["@ca-planner/core"],

  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
      ],
    },
  ],

  // Prisma e ExcelJS rodam como pacotes externos no servidor (não empacotar no bundle).
  serverExternalPackages: ["@prisma/client", "prisma", "exceljs"],
};
