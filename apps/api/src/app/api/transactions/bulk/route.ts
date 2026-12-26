import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { readJson } from "@ca-planner/core/server/http";
import { updateTransactions } from "@ca-planner/core/server/operations/transactions";

export const dynamic = "force-dynamic";

/** POST /api/transactions/bulk { ids: string[], categoryId?: string|null, isTransfer?: boolean } */
export const POST = withUser(async (db, req) => {
  const { ids, ...changes } = await readJson<{ ids?: unknown; categoryId?: string | null; isTransfer?: boolean }>(req);
  const wanted = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
  return NextResponse.json(await updateTransactions(db, wanted, changes));
});
