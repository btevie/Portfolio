import type { NextAction } from "./data/selectors";

export type TodoGroup = NextAction["urgency"] | "follow";

/** A dispute that is late or quiet is a follow-up, not an overdue bill, so it never adds to the "Overdue" count. */
export const todoGroup = (a: Pick<NextAction, "id" | "urgency">): TodoGroup =>
  a.id.startsWith("case:") ? "follow" : a.urgency;
