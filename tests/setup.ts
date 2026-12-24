/** Um banco novo por arquivo de teste, criado pelas mesmas migrações que o app aplica. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, vi } from "vitest";
import { applyMigrations } from "@test-migrate";

const dir = mkdtempSync(path.join(tmpdir(), "ca-planner-test-"));
const dbFile = path.join(dir, "test.db");
applyMigrations(dbFile, path.resolve(import.meta.dirname, "../prisma/migrations"));

process.env.DATABASE_URL = `file:${dbFile}`;
process.env.CA_PLANNER_KEY_FILE = path.join(dir, ".secret-key");
process.env.CA_PLANNER_MODE = "local"; // os testes de login trocam para "server"
process.env.PLUGGY_BASE_URL = "http://pluggy.test";
delete process.env.PLUGGY_CLIENT_ID;
delete process.env.PLUGGY_CLIENT_SECRET;

// Só o relógio é falso: os temporizadores de verdade continuam servindo o Prisma.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-09-15T12:00:00-03:00") });
});

afterAll(async () => {
  const { prisma } = await import("@test-server/prisma");
  await prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});
