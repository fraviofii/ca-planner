/** Roda uma vez, quando o servidor sobe. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { announceSetup } = await import("./setup-link");
    await announceSetup();
  }
}
