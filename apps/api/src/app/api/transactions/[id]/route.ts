import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { readJson } from "@ca-planner/core/server/http";
import { updateTransaction, type TransactionChanges } from "@ca-planner/core/server/operations/transactions";

export const dynamic = "force-dynamic";

/** PATCH /api/transactions/:id — só o que é do usuário: categoria, transferência, notas. */
export const PATCH = withUser<{ id: string }>(async (db, req, { params }) => {
  const { id } = await params;
  return NextResponse.json(await updateTransaction(db, id, await readJson<TransactionChanges>(req)));
});
