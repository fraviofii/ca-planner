/**
 * Como o servidor está rodando (CA_PLANNER_MODE):
 *  - "local": o app de desktop. Um usuário só, sem login, e só aceita a própria máquina.
 *  - "server": vários usuários, com login. É o padrão: quem esquecer de configurar cai no
 *    lado que pede senha, nunca no que deixa entrar.
 */
export function isLocalMode(): boolean {
  const mode = process.env.CA_PLANNER_MODE || "server";
  if (mode !== "local" && mode !== "server") throw new Error(`CA_PLANNER_MODE inválido: "${mode}" (use local ou server).`);
  return mode === "local";
}

/** O endereço que as pessoas usam, sem barra no fim; null se não foi configurado. */
export function publicUrl(): string | null {
  return process.env.PUBLIC_URL?.trim().replace(/\/+$/, "") || null;
}
