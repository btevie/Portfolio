/**
 * The rule for wiping this browser's Overbill data. Erasing cannot be undone, so it needs three things, in order:
 * a backup (or a clear "no backup" choice when there is something to lose), then the exact word DELETE typed by hand.
 * Pure, so the rule is tested without a screen.
 */
export const ERASE_WORD = "DELETE";

export interface EraseInput {
  typed: string;
  /** A backup was downloaded after this dialog opened. An older backup does not count: the data may have changed since. */
  backedUp: boolean;
  /** The person ticked "erase without a backup". */
  withoutBackup: boolean;
  /** There is something of theirs to lose. With nothing but the sample set, no backup is asked for. */
  hasOwnData: boolean;
}
export interface EraseGate { canErase: boolean; backupSettled: boolean; wordOk: boolean; hint: string }

export function eraseGate(i: EraseInput): EraseGate {
  const backupSettled = !i.hasOwnData || i.backedUp || i.withoutBackup;
  const wordOk = i.typed.trim() === ERASE_WORD;
  return {
    canErase: backupSettled && wordOk, backupSettled, wordOk,
    hint: !backupSettled ? "Download a backup first, or tick that you are erasing without one." : !wordOk ? `Type ${ERASE_WORD} in capitals to confirm.` : "Ready. This cannot be undone.",
  };
}
