import type { Rule } from "../audit/types";
import { medicalRules } from "./medical-rules";
import { tariffRules } from "./tariff-rules";
import { usageRules } from "./three-way";
import { approvedRules } from "../pro/approved";
import { nicheRules } from "../niche";

export const domainFindings: Rule = (inv, ctx) => {
  if (inv.isCredit) return [];
  return [...medicalRules(inv, ctx), ...usageRules(inv, ctx), ...approvedRules(inv, ctx), ...tariffRules(inv, ctx), ...nicheRules(inv, ctx)].filter((f) => !ctx.config.disabledRules.includes(f.ruleId));
};
