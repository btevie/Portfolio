export const DEFAULT_MODEL = "llama3.2";
/** Ollama serves some models from its own cloud through the same local address; their names end in "cloud". */
export const isCloudModel = (name: string) => /[:-]cloud$/i.test(name);
/** An Ollama model name such as "mistral:7b". Anything else, including a cloud model, falls back to the default. */
export const modelName = (x: unknown): string | undefined => (typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,80}$/.test(x) && !isCloudModel(x) ? x : undefined);
export type OllamaTag = { name: string; remote_host?: string; remote_model?: string };
/** Ollama treats these spellings as one model: any case, with or without the default registry, "library/" and ":latest". */
const canonical = (name: string) => { const n = name.trim().toLowerCase().replace(/^registry\.ollama\.ai\//, "").replace(/^library\//, ""); return /:[^/]*$/.test(n) ? n : `${n}:latest`; };
const entriesFor = (model: string, tags: OllamaTag[]) => tags.filter((t) => canonical(t.name) === canonical(model));
/** True for a cloud model by name, or a renamed copy of one: it keeps its remote fields in Ollama's list. */
export const runsRemotely = (model: string, tags: OllamaTag[] = []) => isCloudModel(model.replace(/:latest$/i, "")) || entriesFor(model, tags).some((t) => Boolean(t.remote_host || t.remote_model));
export const isInstalled = (model: string, tags: OllamaTag[]) => entriesFor(model, tags).length > 0;
/** The installed models. Throws on an error answer or an unexpected shape, so that nothing is sent on a guess. */
export async function readTags(r: Response): Promise<OllamaTag[]> {
  const models = r.ok ? ((await r.json()) as { models?: unknown } | null)?.models : undefined;
  if (!Array.isArray(models) || !models.every((m) => typeof (m as OllamaTag | null)?.name === "string")) throw new Error("Could not read the list of installed models, so nothing was sent");
  return models as OllamaTag[];
}
export const NOT_INSTALLED = "That model isn’t in Ollama’s list of installed models, so nothing was sent. Download it first or pick another.";
export const CLOUD_REFUSAL = "That is a cloud model, which would send the bill off this computer. Choose a model that runs locally.";
