"use client";
import { useState } from "react";

export function CopyLetter({ text }: { text: string }) {
  const [state, setState] = useState<"" | "ok" | "no">("");
  return (
    <div>
      <button type="button" className="inline-flex h-12 cursor-pointer items-center rounded-full bg-primary px-6 font-semibold text-primary-foreground hover:bg-primary-hover"
        onClick={() => { Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => setState("ok"), () => setState("no")); }}>
        Copy letter
      </button>
      <p role="status" className="mt-2 text-sm text-muted-foreground">{state === "ok" ? "Copied. Fill in the parts in [brackets] before sending." : state === "no" ? "Copying was blocked. Select the letter below and copy it." : ""}</p>
    </div>
  );
}
