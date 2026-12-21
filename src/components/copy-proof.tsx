"use client";
import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { IconSwap, SwapText } from "@/components/ui/fx";
import { Button } from "@/components/ui";
import { copySensitive } from "@/lib/clipboard";
import { proofText } from "@/lib/proof";
import type { AuditFinding, Invoice } from "@/lib/types";

export function CopyProof({ f, inv }: { f: AuditFinding; inv: Invoice }) {
  const [said, setSaid] = useState<"" | "Copied" | "Couldn’t copy">("");
  const copy = () => copySensitive(proofText(f, inv)).then(() => setSaid("Copied"), () => setSaid("Couldn’t copy"));
  return (
    <>
    <Button size="sm" className="min-h-11" onClick={copy}>
      <IconSwap k={said === "Copied" ? "ok" : "copy"}>{said === "Copied" ? <Check className="size-4" /> : <Copy className="size-4" />}</IconSwap>
      <SwapText>{said || "Copy proof"}</SwapText>
    </Button>
    <span role="status" className="sr-only">{said}</span>
    </>
  );
}
