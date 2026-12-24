import { randomUUID } from "node:crypto";

/** A árvore inicial de categorias. Cada usuário novo ganha a sua cópia e muda à vontade. */
export const DEFAULT_CATEGORIES: Array<{ group: string; categories: string[] }> = [
  { group: "Moradia", categories: ["Aluguel / Condomínio", "Energia", "Água", "Internet / Telefone", "Manutenção"] },
  { group: "Alimentação", categories: ["Supermercado", "Restaurantes", "Delivery"] },
  { group: "Transporte", categories: ["Combustível", "Pedágio / Estacionamento", "Apps / Transporte público", "Manutenção do veículo"] },
  { group: "Saúde", categories: ["Plano de saúde", "Farmácia", "Médico / Exames"] },
  { group: "Educação", categories: ["Escola", "Cursos", "Livros"] },
  { group: "Lazer", categories: ["Viagens", "Assinaturas / Streaming", "Entretenimento"] },
  { group: "Compras", categories: ["Roupas", "Eletrônicos", "Casa"] },
  { group: "Financeiro", categories: ["Tarifas bancárias", "Juros / Empréstimos", "Impostos", "Investimentos", "Pagamento de fatura"] },
  { group: "Serviços", categories: ["Serviços profissionais", "Software / Ferramentas"] },
  { group: "Receitas", categories: ["Salário / Pró-labore", "Rendimentos", "Outras receitas"] },
  { group: "Outros", categories: ["Outros"] },
];

/** As linhas para gravar de uma vez, na criação de um usuário. */
export function defaultCategoryRows(userId: string) {
  const groups = DEFAULT_CATEGORIES.map((g, sortOrder) => ({ id: randomUUID(), userId, name: g.group, sortOrder }));
  const categories = DEFAULT_CATEGORIES.flatMap((g, i) => g.categories.map((name, sortOrder) => ({ userId, groupId: groups[i]!.id, name, sortOrder })));
  return { groups, categories };
}
