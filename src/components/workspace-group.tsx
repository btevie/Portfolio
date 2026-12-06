"use client";
import { useState } from "react";
import { motion } from "framer-motion";
import { Check, RotateCcw } from "lucide-react";
import { Owl } from "@/components/ui/owl";
import { Button, Field, fieldClass } from "@/components/ui";
import { Group, Segmented } from "@/components/settings-parts";
import { cn } from "@/lib/cn";
import { triggerHaptic } from "@/lib/haptics";
import { notify } from "@/lib/toast";
import { ACCENTS, applyPhrases, cleanLine, forgetWorkspace, isPersonalised, LIMITS, OWL_MOODS, saveWorkspace, useWorkspace, type Accent, type OwlMood } from "@/lib/workspace";

const SAMPLE = ["Hello Example Supplies team,", "", "I'm reviewing invoice 1042. [The figures and evidence stay exactly as Overbill drafted them.]", "", "I'm happy to share my records.", "Thank you,", "[Your name]"].join("\n");

/** Settings > Profile > "Your workspace": owl mood, accent, a name for the owl and saved push-back phrasing. All of it stays on this device. */
export function WorkspaceGroup() {
  const w = useWorkspace();
  const [draft, setDraft] = useState<Partial<Pick<typeof w, "owlName" | "opener" | "closer" | "signoff">>>({});
  const text = { owlName: draft.owlName ?? w.owlName, opener: draft.opener ?? w.opener, closer: draft.closer ?? w.closer, signoff: draft.signoff ?? w.signoff };
  const dirty = (Object.keys(draft) as (keyof typeof text)[]).some((k) => cleanLine(draft[k], LIMITS[k]) !== w[k]);
  const name = w.owlName || "your owl";

  const pick = (patch: Parameters<typeof saveWorkspace>[0], message: string) => { saveWorkspace(patch); triggerHaptic("light"); notify({ message }); };
  const saveText = () => {
    saveWorkspace({ owlName: text.owlName, opener: text.opener, closer: text.closer, signoff: text.signoff });
    setDraft({}); triggerHaptic("success");
    notify({ message: "Saved on this device. Your wording will be used in your next drafts." });
  };
  const reset = () => { forgetWorkspace(); setDraft({}); triggerHaptic("medium"); notify({ message: "Back to the starting workspace." }); };
  const preview = applyPhrases(SAMPLE, { opener: cleanLine(text.opener, LIMITS.opener), closer: cleanLine(text.closer, LIMITS.closer), signoff: cleanLine(text.signoff, LIMITS.signoff).replace(/[,.]+$/, "") });

  return (
    <Group title="Your workspace" description="Shape Overbill the way you like it. Everything here is yours: it is kept on this device only, never uploaded and never part of a backup, and it never changes an amount.">
      <div className="flex items-center gap-4 px-4 py-4" data-testid="workspace-owl">
        <motion.div key={`${w.mood}-${w.accent}`} initial={{ scale: 0.8, rotate: -6 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 420, damping: 16 }} className="grid size-20 shrink-0 place-items-center rounded-2xl bg-hero">
          <Owl size={64} mood="idle" className={cn(w.accent !== "lavender" && "[filter:drop-shadow(0_2px_0_var(--kawaii-accent))]")} />
        </motion.div>
        <p className="text-sm text-muted-foreground"><span className="font-medium text-foreground">{w.owlName ? `${w.owlName} is on watch.` : "Meet your owl."}</span> {isPersonalised(w) ? "Set up the way you chose it." : "Pick a mood and an accent below and it becomes yours."}</p>
      </div>

      <div className="px-4 pb-4">
        <p className="mb-2 text-sm font-medium">How {name} feels</p>
        <Segmented name="owl-mood" label="Owl mood" value={w.mood} options={OWL_MOODS.map((m) => ({ id: m.id, label: m.label, desc: m.desc }))} onChange={(m: OwlMood) => pick({ mood: m }, `${w.owlName || "Your owl"} is feeling ${m}.`)} />
      </div>

      <div className="px-4 pb-4">
        <p className="mb-2 text-sm font-medium" id="accent-label">Accent</p>
        <div role="radiogroup" aria-labelledby="accent-label" className="flex flex-wrap gap-2">
          {ACCENTS.map((a) => (
            <motion.button key={a.id} type="button" role="radio" aria-checked={w.accent === a.id} whileTap={{ scale: 0.92 }} transition={{ type: "spring", stiffness: 500, damping: 18 }} onClick={() => pick({ accent: a.id as Accent }, `${a.label} accent chosen.`)}
              className={cn("inline-flex h-11 cursor-pointer items-center gap-2 rounded-full px-3.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring", w.accent === a.id ? "bg-card ring-2 ring-primary" : "bg-muted")}>
              <span aria-hidden className="grid size-5 place-items-center rounded-full" style={{ background: a.swatch }}>{w.accent === a.id && <Check className="size-3 text-black/70" />}</span>{a.label}
            </motion.button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 px-4 pb-4 sm:grid-cols-2">
        <Field label="Your owl's name" htmlFor="ws-owl"><input id="ws-owl" maxLength={LIMITS.owlName} className={fieldClass} placeholder="Optional" value={text.owlName} onChange={(e) => setDraft((d) => ({ ...d, owlName: e.target.value }))} /></Field>
        <Field label="Your sign-off" htmlFor="ws-sign"><input id="ws-sign" maxLength={LIMITS.signoff} className={fieldClass} placeholder="Thank you" value={text.signoff} onChange={(e) => setDraft((d) => ({ ...d, signoff: e.target.value }))} /></Field>
        <div className="sm:col-span-2"><Field label="Your opening line when you push back" htmlFor="ws-open"><input id="ws-open" maxLength={LIMITS.opener} className={fieldClass} placeholder="e.g. I value working with you, and I'd like to get this right." value={text.opener} onChange={(e) => setDraft((d) => ({ ...d, opener: e.target.value }))} /></Field></div>
        <div className="sm:col-span-2"><Field label="Your closing line" htmlFor="ws-close"><input id="ws-close" maxLength={LIMITS.closer} className={fieldClass} placeholder="e.g. A written reply by email is all I need." value={text.closer} onChange={(e) => setDraft((d) => ({ ...d, closer: e.target.value }))} /></Field></div>
        <div className="sm:col-span-2">
          <p className="mb-1 text-xs text-muted-foreground">How it will read in your dispute drafts</p>
          <pre data-testid="workspace-preview" className="whitespace-pre-wrap rounded-lg bg-muted px-3 py-2 font-sans text-xs leading-relaxed">{preview}</pre>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <Button type="button" onClick={reset} disabled={!isPersonalised(w) && !dirty}><RotateCcw className="size-4" aria-hidden />Start over</Button>
        <Button type="button" variant="primary" onClick={saveText} disabled={!dirty}>Save my wording</Button>
      </div>
    </Group>
  );
}
