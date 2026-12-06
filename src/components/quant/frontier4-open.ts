/** How the command palette asks for the level-4 card, whether or not it is on screen yet. */
export const OPEN_FRONTIER4 = "overbill-frontier4";
let pending = false;
export function openFrontier4() { pending = true; window.dispatchEvent(new Event(OPEN_FRONTIER4)); }
export function consumeFrontier4() { const was = pending; pending = false; return was; }
