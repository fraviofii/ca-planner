import { NextResponse } from "next/server";
import { withUser } from "@/with-user";
import { getPluggyCredentials } from "@ca-planner/core/server/settings";

export const dynamic = "force-dynamic";

export const GET = withUser(async (db) => {
  const { creds, source } = await getPluggyCredentials(db);
  return NextResponse.json({
    pluggyConfigured: Boolean(creds),
    pluggySource: source,
    databaseUrl: process.env.DATABASE_URL ?? null,
  });
});
