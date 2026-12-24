import path from "node:path";
import { defineConfig } from "vitest/config";

const at = (p: string) => path.resolve(import.meta.dirname, p);

export default defineConfig({
  resolve: {
    alias: [
      // Os testes só conhecem o código por estes nomes; mudar uma pasta de lugar muda só aqui.
      { find: /^@test-api\//, replacement: `${at("apps/api/src/app/api")}/` },
      { find: /^@test-shared\//, replacement: `${at("packages/core/src")}/` },
      { find: /^@test-server\//, replacement: `${at("packages/core/src/server")}/` },
      { find: /^@test-migrate$/, replacement: at("scripts/migrate.cjs") },
      { find: /^@\//, replacement: `${at("apps/api/src")}/` },
      { find: /^@test-web-files$/, replacement: at("apps/api/src/serve-web.ts") },
    ],
  },
  test: {
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    // Cada arquivo tem o seu processo e, portanto, o seu banco e o seu PrismaClient.
    pool: "forks",
    env: { TZ: "America/Sao_Paulo" },
  },
});
