import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { isLocalMode } from "@ca-planner/core/server/mode";
import { getPluggyCredentials } from "@ca-planner/core/server/settings";

export const dynamic = "force-dynamic";

export const GET = withUser(async (db) => {
  const { creds, source } = await getPluggyCredentials(db);
  return NextResponse.json({
    pluggyConfigured: Boolean(creds),
    pluggySource: source,
    databaseUrl: isLocalMode() ? (process.env.DATABASE_URL ?? null) : null, // o caminho no servidor não é da conta de ninguém,
  });
});
