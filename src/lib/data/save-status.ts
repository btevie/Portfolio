/** Some saves only finish later (large data, the sealed copy). They report here, so a failure is shown instead of passing silently. */
let broken = false;
const listeners = new Set<() => void>();
export const saveBroken = () => broken;
export function reportSave(ok: boolean) {
  if (broken === !ok) return;
  broken = !ok;
  listeners.forEach((l) => l());
}
export function onSaveStatus(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

/** The second copy (IndexedDB mirror and daily snapshots) could not be written. The main save is unaffected, so this is a warning, not a failure. */
let mirrorBroken = false;
export const mirrorFailed = () => mirrorBroken;
export function reportMirror(ok: boolean) {
  if (mirrorBroken === !ok) return;
  mirrorBroken = !ok;
  listeners.forEach((l) => l());
}
