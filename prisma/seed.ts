/**
 * Semeia a árvore inicial de categorias (pt-BR). Idempotente: só insere o que não existe,
 * nunca apaga ou renomeia o que o usuário já alterou.
 *
 *   npm run db:seed
 */
import "../scripts/env.mjs";
import { dbFor } from "@ca-planner/core/server/db";
import { DEFAULT_CATEGORIES } from "@ca-planner/core/server/default-categories";
import { localUserId } from "@ca-planner/core/server/owner";
import { prisma } from "@ca-planner/core/server/prisma";

async function main() {
  const db = dbFor(await localUserId());
  const userId = db.$userId;
  let created = 0;
  for (const [gi, g] of DEFAULT_CATEGORIES.entries()) {
    const group = await db.categoryGroup.upsert({
      where: { userId_name: { userId, name: g.group } },
      update: {},
      create: { userId, name: g.group, sortOrder: gi },
    });
    for (const [ci, name] of g.categories.entries()) {
      const existing = await db.category.findUnique({ where: { groupId_name: { groupId: group.id, name } } });
      if (!existing) {
        await db.category.create({ data: { userId, name, groupId: group.id, sortOrder: ci } });
        created++;
      }
    }
  }
  console.log(`Seed concluído: ${created} categoria(s) nova(s).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
