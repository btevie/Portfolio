import { createLucideIcon } from "lucide-react";

type Node = [string, Record<string, string | number>];
/** Lucide's legacy iconNode format wants a key on every shape; add them here so React does not warn. */
const make = (name: string, nodes: Node[]) => createLucideIcon(name, nodes.map(([t, a], i) => [t, { ...a, key: `${i}` }]) as never);

/**
 * The friendly set for navigation and shortcuts: bigger, simpler shapes, and a tiny face on the ones that stand for "things" (home, bill, purse, jar).
 * Same grammar as every other icon: 24x24, 1.5 stroke, round caps and joins. Eyes are zero-length strokes, which the round cap turns into dots.
 */
const eyes = (x1: number, x2: number, y: number) => [["path", { d: `M${x1} ${y}h.01` }], ["path", { d: `M${x2} ${y}h.01` }]] as [string, Record<string, string>][];

export const CuteHome = make("cute-home", [
  ["path", { d: "M4 11.2 11.2 4.6a1.2 1.2 0 0 1 1.6 0L20 11.2V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z" }],
  ...eyes(9.5, 14.5, 13),
  ["path", { d: "M10 16.2q2 1.7 4 0" }],
]);

export const CuteBills = make("cute-bills", [
  ["path", { d: "M6 3.5A.5.5 0 0 1 6.5 3h11a.5.5 0 0 1 .5.5V21l-2.25-1.5L13.5 21 12 19.5 10.5 21l-2.25-1.5L6 21z" }],
  ...eyes(9.5, 14.5, 8),
  ["path", { d: "M10 11q2 1.7 4 0" }],
  ["path", { d: "M9.5 15h5" }],
]);

export const CutePurse = make("cute-purse", [
  ["path", { d: "M9 3.5h6l-1.4 3h-3.2z" }],
  ["path", { d: "M10.4 6.5C6.5 8.6 4 11.8 4 15c0 3.3 3.6 6 8 6s8-2.7 8-6c0-3.2-2.5-6.4-6.4-8.5" }],
  ...eyes(9.8, 14.2, 13.5),
  ["path", { d: "M10.3 16.2q1.7 1.5 3.4 0" }],
]);

export const CuteChat = make("cute-chat", [
  ["path", { d: "M5 4.5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-6l-4.5 3.500V16.500H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z" }],
  ["path", { d: "M12 8v3" }],
  ["path", { d: "M12 13.500h.01" }],
]);

export const CuteSliders = make("cute-sliders", [
  ["path", { d: "M4 7h9" }], ["path", { d: "M19 7h1" }], ["circle", { cx: 16, cy: 7, r: 2.5 }],
  ["path", { d: "M4 17h1" }], ["path", { d: "M11 17h9" }], ["circle", { cx: 8, cy: 17, r: 2.5 }],
]);

export const CuteScan = make("cute-scan", [
  ["path", { d: "M4 8V6.500A2.5 2.5 0 0 1 6.5 4H8" }], ["path", { d: "M16 4h1.500A2.5 2.5 0 0 1 20 6.500V8" }],
  ["path", { d: "M20 16v1.500a2.5 2.5 0 0 1-2.5 2.500H16" }], ["path", { d: "M8 20H6.500A2.5 2.5 0 0 1 4 17.500V16" }],
  ["path", { d: "m12 8.8.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9z" }],
]);

export const CuteTodo = make("cute-todo", [
  ["rect", { x: 5, y: 4.5, width: 14, height: 16.5, rx: 3 }],
  ["path", { d: "M9 4.500V3.500h6v1" }],
  ["path", { d: "m9.2 13 2 2 3.6-4" }],
]);

export const CuteShop = make("cute-shop", [
  ["path", { d: "M3 10 4.5 4.500h15L21 10c0 1.4-1.3 2.5-3 2.500S15 11.4 15 10c0 1.4-1.3 2.5-3 2.500S9 11.4 9 10c0 1.4-1.3 2.5-3 2.500S3 11.4 3 10z" }],
  ["path", { d: "M5 12.500V20a.5.5 0 0 0 .5.5h13a.5.5 0 0 0 .5-.5v-7.5" }],
  ["path", { d: "M10 20.500v-4h4v4" }],
]);

export const CuteBank = make("cute-bank", [
  ["path", { d: "M3.5 9.5 12 4l8.5 5.500z" }],
  ["path", { d: "M6.5 12.500v5" }], ["path", { d: "M10.2 12.500v5" }], ["path", { d: "M13.8 12.500v5" }], ["path", { d: "M17.5 12.500v5" }],
  ["path", { d: "M4 20.500h16" }],
]);

export const CuteJar = make("cute-jar", [
  ["path", { d: "M8.5 3.500h7" }],
  ["path", { d: "M7.5 6.500h9a2 2 0 0 1 2 2V18a3 3 0 0 1-3 3h-7a3 3 0 0 1-3-3V8.500a2 2 0 0 1 2-2z" }],
  ...eyes(9.8, 14.2, 12),
  ["path", { d: "M10.3 15q1.7 1.5 3.4 0" }],
]);
