import { api } from "@ca-planner/core/client";

/** O endereço do servidor. No Connect as telas têm um endereço só delas, que não serve para fora. */
export async function serverOrigin(): Promise<string> {
  return window.caPlanner?.isConnect ? (await api<{ server: string }>("/connect/state")).server : window.location.origin;
}

/**
 * O app autônomo ainda não atende assistentes: a porta muda a cada abertura e só a janela
 * dele é aceita. A página fica escondida lá até haver uma ponte.
 */
export const hasAssistants = () => !window.caPlanner?.isDesktop || window.caPlanner.isConnect;
