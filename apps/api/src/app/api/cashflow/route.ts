import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { getCashFlow } from "@ca-planner/core/server/operations/cash-flow";

export const dynamic = "force-dynamic";

/** GET /api/cashflow?accountId= */
export const GET = withUser(async (db, req) => {
  return NextResponse.json(await getCashFlow(db, new URL(req.url).searchParams.get("accountId") || null));
});
