# Agent run: how it works

An extra check for whoever runs Overbill, not a public feature. It is in no menu or search, and a production build answers "not found" unless `OVERBILL_AGENTS=1` is set when building and running.

`/agents` checks every bill with a supervisor and six specialists. The agents are deterministic code over Overbill's own audit engine. No language model is involved, so a run is repeatable and no bill leaves the browser.

```
Supervisor ─ per bill ─▶ Intake ▶ Verifier ▶ Auditor ▶ Payment guard ▶ Reviewer ▶ Drafter (only if something was found)
                                              └ verdict: clear | draft ready | needs you | escalated
```

## Recovery
| Failure | Response | Code |
|---|---|---|
| Crash, no answer, output that fails its check | up to 3 attempts with backoff | `runtime.ts` |
| 4 failures in a row | circuit opens for 3 calls, then one probe | `runtime.ts` |
| Auditor still down | exact-cent rules only; the bill cannot be marked clear | `supervisor.ts` |
| Drafter still down | plain list of requests | `bill-agents.ts` |
| No fallback | escalated to the person | `supervisor.ts` |

"Break things on purpose" injects these faults from a seeded generator, so a failing run can be replayed. A test runs five seeds and checks that no bill is cleared under failure that a clean run would not clear.

## Audit trail
`journal.ts` appends every step to a SHA-256 hash chain over canonical JSON. It is tamper-evident, not immutable: whoever controls the browser can rebuild it. Keeping the last hash elsewhere closes that gap. Entries hold bill ids and outcomes, not names or amounts.

## Observability
Each call is a span with a parent, so a run is one tree. The page shows calls, failures, fallbacks and p50/p95 per agent, and exports OTLP/JSON.

## Limits
- A time limit cannot interrupt synchronous code that is already running.
- One browser, one user. There is no server queue, so a closed tab ends the run.
- Agents propose. Sending and paying stay with the person.
