"use client";
import { useState } from "react";
import { fieldClass } from "@/components/ui";
import { cleanTerms } from "@/lib/data/validate-state";
import { actions, useAppState } from "@/lib/data/store";

/** Account numbers or names the patterns would miss. Masked in Privacy mode and in redacted exports. */
export function HiddenWords() {
  const saved = (useAppState().settings.redactTerms ?? []).join("\n");
  const [text, setText] = useState<string | null>(null);
  return (
    <div className="px-4 py-3">
      <label htmlFor="hidden-words" className="mb-1.5 block text-sm font-medium">Also hide these words</label>
      <textarea id="hidden-words" rows={3} className={fieldClass} placeholder="One per line, 3 characters or more" value={text ?? saved} onChange={(e) => setText(e.target.value)}
        onBlur={() => { if (text !== null) actions.updateSettings({ redactTerms: cleanTerms(text.split("\n")) }); setText(null); }} />
    </div>
  );
}
