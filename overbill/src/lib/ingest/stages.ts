/** The four things a person sees happen to a file. `step` is how far it has got: 0 Reading, 1 Parsing, 2 Checking, 3 Done. */
export const INTAKE_STEPS = ["Reading", "Parsing", "Checking", "Done"] as const;
export type StepState = "done" | "active" | "todo";

export function stepStates(step: number, finished: boolean): StepState[] {
  return INTAKE_STEPS.map((_, i) => (finished || i < step ? "done" : i === step ? "active" : "todo"));
}
