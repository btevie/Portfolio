"use client";
import { useState } from "react";
import { Download, ShieldCheck } from "lucide-react";
import { Button, Modal, fieldClass } from "@/components/ui";
import { DisabledWhyButton } from "@/components/ui/action-buttons";
import { useBackupStamp } from "@/lib/backup";
import { actions } from "@/lib/data/store";
import { eraseExtras } from "@/lib/data/erase-extras";
import { stopBackupFile } from "@/lib/file-backup";
import { ERASE_WORD, eraseGate } from "@/lib/erase-guard";
import { forgetLocalFlags } from "@/lib/get-started";
import { clearLeverage } from "@/lib/leverage-store";
import { EMPTY_MONEY, moneyActions } from "@/lib/money/store";

/**
 * Erase everything Overbill keeps in this browser. Mount it only while it is open: opening it starts a fresh check, so a backup
 * from earlier does not count. Backup first, then the word DELETE; nothing is erased until both are settled.
 */
export function EraseDialog({ onClose, onBackup, hasOwnData, onDone, action = "Erase everything", suspended = false }: {
  onClose: () => void;
  /** Starts the download of a backup. The dialog notices when it really happened. */
  onBackup: () => void;
  hasOwnData: boolean;
  onDone: (ok: boolean) => void;
  /** True while another notice sits on top (the backup warning); this one keeps its state but steps aside. */
  suspended?: boolean;
  /** The wording on the final button. */
  action?: string;
}) {
  const [openedAt] = useState(() => Date.now());
  const [typed, setTyped] = useState("");
  const [withoutBackup, setWithoutBackup] = useState(false);
  const last = useBackupStamp();
  const backedUp = typeof last === "number" && last >= openedAt;
  const gate = eraseGate({ typed, backedUp, withoutBackup, hasOwnData });
  const erase = async () => {
    if (!gate.canErase) return;
    // First of all: forget the automatic backup file, so nothing below can write emptied data over it.
    await stopBackupFile().catch(() => { /* no file was chosen, or IndexedDB is unavailable */ });
    void actions.clearAll().then(async (ok) => { const rest = await eraseExtras(); onDone(ok && rest); });
    moneyActions.replace(EMPTY_MONEY); // the money hub and the evidence timeline live beside the main data
    clearLeverage();
    forgetLocalFlags();
    onClose();
  };
  return (
    <Modal open={!suspended} onClose={onClose} title="Erase all data?">
      <p className="text-sm text-muted-foreground">This permanently removes every invoice, vendor, case, saved setting and your profile from this browser. Nothing is sent anywhere, and nothing can be recovered afterwards.</p>
      {hasOwnData && (
        <div className="mt-4 rounded-xl border border-border bg-muted/40 p-3 text-sm" data-testid="erase-backup">
          <p className="font-medium">1. Keep a copy first</p>
          {backedUp
            ? <p role="status" className="mt-1 flex items-center gap-1.5 text-ok"><ShieldCheck className="size-4" aria-hidden />Backup downloaded. Keep the file somewhere safe: it is the only copy.</p>
            : <>
                <Button className="mt-2 min-h-11" onClick={onBackup}><Download className="size-4" aria-hidden />Download a backup</Button>
                <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-3"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" checked={withoutBackup} onChange={(e) => setWithoutBackup(e.target.checked)} />Erase without a backup. I understand I cannot get this data back.</label>
              </>}
        </div>
      )}
      <label htmlFor="erase-word" className="mt-4 block text-sm font-medium">{hasOwnData ? "2. " : ""}Type {ERASE_WORD} to confirm
        <input id="erase-word" autoComplete="off" autoCapitalize="characters" spellCheck={false} className={`${fieldClass} mt-1.5`} value={typed} onChange={(e) => setTyped(e.target.value)} />
      </label>
      <p className="mt-2 text-xs text-muted-foreground" role="status" data-testid="erase-hint">{gate.hint}</p>
      <div className="mt-5 flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><DisabledWhyButton variant="danger" blocked={!gate.canErase} reason={hasOwnData && !backedUp && !withoutBackup ? "Download a backup first, or tick the box to erase without one." : `Type ${ERASE_WORD} in the box to unlock this.`} onClick={() => void erase()}>{action}</DisabledWhyButton></div>
    </Modal>
  );
}
