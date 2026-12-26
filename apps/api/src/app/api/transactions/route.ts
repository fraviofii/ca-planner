import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { badRequest } from "@ca-planner/core/server/http";
import { parseTransactionFilters } from "@ca-planner/core/server/transaction-filters";
import { listTransactions } from "@ca-planner/core/server/operations/transactions";

export const dynamic = "force-dynamic";

/**
 * GET /api/transactions?from=&to=&accountId=&categoryId=(id|none)&q=&transfers=(include|exclude|only)
 */
export const GET = withUser(async (db, req) => {
  const filters = parseTransactionFilters(new URL(req.url).searchParams);
  if (!filters) return badRequest("Datas devem ser AAAA-MM-DD.");
  return NextResponse.json(await listTransactions(db, filters));
});
