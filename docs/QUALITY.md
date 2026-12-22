# What Overbill has to be good at

Working software comes first. Which other qualities matter depends on who is using it, through which channel, to do what.

## User, channel, functionality

| User | Channel | What they do | Qualities that matter most |
| --- | --- | --- | --- |
| Person checking their own bill | Phone browser or installed app | Photograph or add a bill, read the finding, send the message | Usability, accuracy of reading, privacy |
| Same person, later | Phone or desktop | Track a dispute and the money back | Data safety, reminders that are right |
| Person who does the books | Desktop browser | Many bills, reconcile, pay run, exports | Accuracy of sums, performance with many bills, undo |
| Manager or owner | Desktop browser, printed or exported pages | See totals and what needs a decision | Correct totals, plain summaries |
| Sender of a bill | Email forwarding, Gmail scan (server) | Bills arrive without being uploaded by hand | Security, no lost or doubled bills |
| Anyone offline | Installed app | Open the app and saved bills | Availability |

The roles are a working assumption. Nobody outside the project has been observed yet (see `USER_TEST.md`).

## Accuracy

A wrong finding costs more trust than a missing one.

- Money is calculated with decimal arithmetic, not floating point.
- `npm run eval` runs the reading and finding checks against made-up bills.
- Not yet measured: error rates on real bills.

## Performance and scalability

Performance is how fast one person's action finishes. Scalability is what happens as bills or people grow.

- Bills are read and checked in the user's browser, so more users add little server load.
- The server holds accounts, sessions and waiting emailed bills in one SQLite file. That suits one server process. Several servers would need a shared database.
- Not yet measured: speed on a slow phone with several hundred bills.

## Backend concepts that apply here

| Concept | Where |
| --- | --- |
| Transactions, constraints | `src/server/db.ts` |
| Rate limits, lockout with growing delays | `src/server/limits.ts` |
| Timeouts on outside calls | `src/server/*.ts` |
| Duplicate emails counted once | `src/server/inbound-mail.ts` |
| Signed-secret check on the incoming mail hook | `src/app/api/inbox/inbound/route.ts` |
| Health check | `GET /api/health` |

Left out on purpose at this size: caching servers, read replicas, sharding, message brokers, CQRS, event sourcing and circuit breakers.

## Before a release

`npm run typecheck && npm run lint && npm test && npm run test:e2e && npm run build`
