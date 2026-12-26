import { parseStoredState } from "./data/validate-state";
import { inspectWorkspace } from "./guard/sovereignty";
import { restoreLeverage } from "./leverage-store";
import { moneyActions } from "./money/store";
import { restoreRecon } from "./recon/store";
import { subActions } from "./subs/store";

/**
 * A backup file as the recovery screens read it: either a full backup (bills plus subscriptions, money, statements) or the bare saved data.
 * Null when it is neither. `applySideStores` puts back what is kept beside the bills; call it only after the bills are safely restored.
 */
export function openBackup(text: string): { state: string; applySideStores: () => Promise<void> } | null {
  const found = inspectWorkspace(text);
  const ws = found.ok ? found.ws : null;
  const state = ws ? ws.state : text;
  if (!parseStoredState(state)) return null;
  return {
    state,
    async applySideStores() {
      if (!ws) return;
      if (ws.subscriptions !== undefined && ws.subscriptions !== null) subActions.replace(ws.subscriptions);
      if (ws.money !== undefined) moneyActions.replace(ws.money);
      if (ws.recon !== undefined) restoreRecon(ws.recon);
      if (ws.leverage !== undefined) await restoreLeverage(ws.leverage);
    },
  };
}
