import { createFixture } from "./fixtures";
import { sandboxKey, type ProfileId } from "./profiles";
import type { Repository } from "./repository";
import { parseStoredState } from "./validate-state";
import { reportSave } from "./save-status";

/** A repository that only ever touches sessionStorage. No mirror, no snapshots, no backup file, no IndexedDB. */
export function sandboxRepository(id: ProfileId, today: string): Repository {
  const key = sandboxKey(id);
  return {
    load() {
      try { const raw = window.sessionStorage.getItem(key); const parsed = raw ? parseStoredState(raw) : null; if (parsed) return parsed; } catch { /* blocked: start fresh */ }
      return { state: createFixture(id, today), dropped: 0 };
    },
    save(state) { try { window.sessionStorage.setItem(key, JSON.stringify(state)); reportSave(true); return true; } catch { return false; } },
    clear() { try { window.sessionStorage.removeItem(key); } catch { /* ignore */ } },
  };
}
