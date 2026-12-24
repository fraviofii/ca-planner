import { issueSetupToken } from "@ca-planner/core/server/auth/users";
import { isLocalMode, publicUrl } from "@ca-planner/core/server/mode";

/** Sem administrador, põe no registro o link que cria o primeiro. */
export async function announceSetup(log: (line: string) => void = console.log): Promise<void> {
  if (isLocalMode()) return;
  const base = publicUrl();
  if (base && !/^https?:\/\/[^/]+$/.test(base)) throw new Error(`PUBLIC_URL inválido: "${base}" (use algo como https://financas.exemplo.com).`);
  const token = await issueSetupToken();
  if (!token) return;
  // Em desenvolvimento a interface está noutro servidor, na porta 3000.
  const port = process.env.NODE_ENV === "development" ? 3000 : process.env.PORT || 3000;
  log(`\nAinda não há administrador. Crie o primeiro neste endereço (vale por 24 horas, uma vez):\n\n  ${base ?? `http://localhost:${port}`}/definir-senha#${token}\n`);
}
