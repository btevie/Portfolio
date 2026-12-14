/** Runs once when the server starts. A login server with missing or unsafe settings stops here instead of failing on first use. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { configProblems } = await import("./server/config");
  const problems = configProblems();
  if (problems.length) throw new Error(`Overbill cannot start the login server:\n- ${problems.join("\n- ")}`);
}
