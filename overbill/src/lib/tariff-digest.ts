/**
 * Is a saved tariff receipt whole and unedited? Shape and digest only, so loading data needs none of the tariff engine.
 * Whether the rules still give the same answer is checked where the receipt is shown (`verifyProof`).
 */
import { canonical, sha256Hex } from "./state-ledger";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function proofIntact(p: unknown): boolean {
  try {
    if (!isObj(p)) return false;
    const { digest, ...body } = p;
    const inputs = body.inputs, rules = isObj(inputs) ? inputs.rules : null;
    return body.v === 1 && (body.scope === "bill" || body.scope === "tariff-lines") && typeof body.status === "string"
      && ["residualCents", "nearestCents", "minCents", "maxCents"].every((k) => Number.isSafeInteger(body[k]))
      && isObj(inputs) && Number.isSafeInteger(inputs.billedCents) && isObj(rules) && Array.isArray(rules.usage) && Array.isArray(rules.fees)
      && digest === sha256Hex(canonical(body));
  } catch { return false; }
}
