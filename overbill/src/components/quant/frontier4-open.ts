/** How the command palette asks for the level-4 card, whether or not it is on screen yet. */
export const OPEN_FRONTIER4 = "overbill-frontier4";
/** The ask stays valid for a few seconds: the palette may also move to another bill, which mounts a fresh card that has missed the event. */
const WINDOW_MS = 4000;
let askedAt = 0;
export function openFrontier4() { askedAt = Date.now(); window.dispatchEvent(new Event(OPEN_FRONTIER4)); }
export function consumeFrontier4() { return Date.now() - askedAt < WINDOW_MS; }
