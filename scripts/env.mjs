/**
 * Ambiente de quem roda a partir da pasta do projeto: carrega o .env da raiz e resolve o
 * banco para um caminho absoluto.
 *
 * O Prisma lê o relativo a partir de prisma/ ("file:../data/x.db"), mas os servidores
 * rodam cada um na sua pasta — sem isto, cada processo acharia um banco diferente.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

config({ path: path.join(ROOT, ".env"), quiet: true });

// Da pasta do projeto o normal é usar sozinho, sem login. O servidor construído não passa
// por aqui: lá, sem configuração nenhuma, o padrão é pedir login.
process.env.CA_PLANNER_MODE ||= "local";

const url = process.env.DATABASE_URL;
if (url?.startsWith("file:")) {
  const [file, query] = url.slice("file:".length).split("?");
  const absolute = path.isAbsolute(file) ? file : path.resolve(ROOT, "prisma", file);
  process.env.DATABASE_URL = `file:${absolute}${query ? `?${query}` : ""}`;
}
const keyFile = process.env.CA_PLANNER_KEY_FILE;
if (keyFile) process.env.CA_PLANNER_KEY_FILE = path.resolve(ROOT, keyFile);
