import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { badRequest, readJson } from "@ca-planner/core/server/http";

export const dynamic = "force-dynamic";

export const GET = withUser(async (db) => {
  const connections = await db.connection.findMany({
    orderBy: { nickname: "asc" },
    include: {
      accounts: {
        orderBy: { name: "asc" },
        include: { _count: { select: { transactions: true } } },
      },
    },
  });
  return NextResponse.json({
    connections: connections.map((c) => ({
      ...c,
      accounts: c.accounts.map((a) => ({ ...a, transactions: a._count.transactions, _count: undefined })),
    })),
  });
});

/** POST /api/connections { itemId, nickname } */
export const POST = withUser(async (db, req) => {
  const body = await readJson<{ itemId?: string; nickname?: string }>(req);
  const itemId = body.itemId?.trim();
  const nickname = body.nickname?.trim();
  if (!itemId) return badRequest("itemId obrigatório (vem do Dashboard da Pluggy).");
  if (!nickname) return badRequest("Apelido obrigatório.");
  try {
    const c = await db.connection.create({ data: { userId: db.$userId, itemId, nickname } });
    return NextResponse.json(c, { status: 201 });
  } catch {
    return badRequest("Já existe uma conexão com esse itemId.", 409);
  }
});
