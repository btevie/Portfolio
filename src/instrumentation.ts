/** Runs once when the server starts. A login server with missing or unsafe settings stops here instead of failing on first use. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { enforceConfig } = await import("./server/config");
  enforceConfig();
}
