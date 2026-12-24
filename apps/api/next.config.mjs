import { ROOT } from "../../scripts/env.mjs"; // em desenvolvimento, é quem carrega o .env da raiz

/** @type {import("next").NextConfig} */
export default {
  // O app de desktop empacotado roda este servidor sozinho, sem node_modules ao lado:
  // "standalone" junta o servidor e só as dependências que ele realmente usa.
  output: "standalone",
  outputFileTracingRoot: ROOT,
  // Só serviria para redimensionar imagens, o que este servidor não faz; são 30 MB nativos.
  outputFileTracingExcludes: { "/**": ["**/node_modules/@img/**", "**/node_modules/sharp/**"] },
  transpilePackages: ["@ca-planner/core"],

  headers: async () => [
    {
      source: "/:path*",
      headers: [
        // Os scripts embutidos nas páginas vêm do export do Next; o resto, só deste servidor.
        {
          key: "Content-Security-Policy",
          value:
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
            "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
        },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
      ],
    },
  ],

  // Prisma e ExcelJS rodam como pacotes externos no servidor (não empacotar no bundle).
  serverExternalPackages: ["@prisma/client", "prisma", "exceljs"],
};
