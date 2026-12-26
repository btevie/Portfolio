import { createLucideIcon } from "lucide-react";

type Node = [string, Record<string, string | number>];
/** Lucide's legacy iconNode format wants a key on every shape; add them here so React does not warn. */
const make = (name: string, nodes: Node[]) => createLucideIcon(name, nodes.map(([t, a], i) => [t, { ...a, key: `${i}` }]) as never);

/**
 * Overbill's own icons. Built with the same factory as the core set: 24x24 viewBox, round caps and joins, and the 1.5 stroke
 * the global icon rule applies. Corners are rounded the way the Lucide set rounds them, so they sit in one family.
 */
export const OverchargeFlag = make("overcharge-flag", [
  ["path", { d: "M5 21V4", key: "k1" }],
  ["path", { d: "M5 4h12.5a.5.5 0 0 1 .4.8L15 9l2.9 4.2a.5.5 0 0 1-.4.8H5", key: "k2" }],
]);

export const PriceHike = make("price-hike", [
  ["path", { d: "M5 4h14", key: "k3" }],
  ["path", { d: "M12 20V9", key: "k4" }],
  ["path", { d: "m7.5 13.5 4.5-4.5 4.5 4.5", key: "k5" }],
]);

export const IbanHold = make("iban-hold", [
  ["path", { d: "M3 9.5 11.4 4a1 1 0 0 1 1.2 0L21 9.5H3Z", key: "k6" }],
  ["path", { d: "M10 13v4", key: "k7" }],
  ["path", { d: "M14 13v4", key: "k8" }],
  ["path", { d: "M3 20.5h18", key: "k9" }],
]);

export const ContractWindow = make("contract-window", [
  ["rect", { x: 3, y: 4, width: 18, height: 17, rx: 2, key: "k10" }],
  ["path", { d: "M3 9h18", key: "k11" }],
  ["path", { d: "M8 2.5V6", key: "k12" }],
  ["path", { d: "M16 2.5V6", key: "k13" }],
  ["path", { d: "M7.5 13v4", key: "k14" }],
  ["path", { d: "M16.5 13v4", key: "k15" }],
  ["path", { d: "M7.5 15h9", key: "k16" }],
]);

export const ZeroFeeShield = make("zero-fee-shield", [
  ["path", { d: "M12 3 4.6 5.8a1 1 0 0 0-.6.9V12c0 4.4 3.2 7.4 7.6 8.9a1 1 0 0 0 .8 0C16.8 19.4 20 16.4 20 12V6.7a1 1 0 0 0-.6-.9L12 3Z", key: "k17" }],
  ["ellipse", { cx: 12, cy: 12, rx: 2.5, ry: 3.5, key: "k18" }],
]);
