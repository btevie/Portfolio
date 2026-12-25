"use client";
import { useState } from "react";
import { Check } from "lucide-react";
import { Card } from "@/components/ui/card";
import { answerIntake, INTAKE_QUESTIONS, intakeReply, nextQuestion, type IntakeKey } from "@/lib/intake";
import { actions, useAppState } from "@/lib/data/store";

/** One question at a time, each answered with one tap. `onGo` takes the person to where their bill goes in. */
export function IntakeCard({ onGo }: { onGo: (where: string | undefined) => void }) {
  const answers = useAppState().settings.intake ?? {};
  const [finishedHere, setFinishedHere] = useState(false); // the payoff stays on screen after the last tap, not on later visits
  if (answers.done && !finishedHere) return null;
  const at = nextQuestion(answers), q = INTAKE_QUESTIONS[at];
  const last = at > 0 ? INTAKE_QUESTIONS[at - 1] : undefined;
  const reply = last ? intakeReply(last.key, answers[last.key]) : "";

  function pick(key: IntakeKey, value: string) {
    const next = answerIntake(answers, key, value);
    if (next.done) setFinishedHere(true);
    actions.updateSettings({ intake: next });
    if (next.done) onGo(next.where);
  }

  return (
    <Card className="p-4 sm:p-5" data-testid="intake-card">
      <p role="status" className={reply ? "mb-3 flex items-start gap-2 text-sm" : "sr-only"}>
        {reply && <><Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /><span>{reply}</span></>}
      </p>
      {q && (
        <div role="group" aria-labelledby="intake-q">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="intake-q" className="display text-base font-semibold">{q.ask}</h2>
            <span className="num shrink-0 text-xs text-muted-foreground">{at + 1} of {INTAKE_QUESTIONS.length}</span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {q.options.map((o) => <button key={`${q.key}-${o.value}`} type="button" data-haptic="light" onClick={() => pick(q.key, o.value)} className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-primary/40 px-4 text-sm font-medium outline-none hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]">{o.label}</button>)}
          </div>
          <button type="button" onClick={() => { actions.updateSettings({ intake: { ...answers, done: true } }); onGo(undefined); }} className="mt-2 inline-flex min-h-11 cursor-pointer items-center text-sm text-muted-foreground underline underline-offset-4">Skip, just paste a bill</button>
        </div>
      )}
    </Card>
  );
}
