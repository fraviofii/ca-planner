import { withAdmin } from "@/with-user";
import { issueUserLink } from "@ca-planner/core/server/auth/users";

export const dynamic = "force-dynamic";

/** Um link novo (convite ou troca de senha); o anterior deixa de valer. */
export const POST = withAdmin<{ id: string }>(async (_user, _req, { params }) => Response.json(await issueUserLink((await params).id)));
