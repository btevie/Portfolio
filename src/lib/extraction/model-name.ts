export const DEFAULT_MODEL = "llama3.2";
/** Ollama serves some models from its own cloud through the same local address; their names end in "cloud". */
export const isCloudModel = (name: string) => /[:-]cloud$/i.test(name);
/** An Ollama model name such as "mistral:7b". Anything else, including a cloud model, falls back to the default. */
export const modelName = (x: unknown): string | undefined => (typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,80}$/.test(x) && !isCloudModel(x) ? x : undefined);
export type OllamaTag = { name: string; remote_host?: string; remote_model?: string };
/** True for a cloud model by name, or a renamed copy of one: it keeps its remote fields in Ollama's list. */
export const runsRemotely = (model: string, tags: OllamaTag[] = []) => isCloudModel(model) || tags.some((t) => (t.name === model || t.name === `${model}:latest`) && Boolean(t.remote_host || t.remote_model));
export const CLOUD_REFUSAL = "That is a cloud model, which would send the bill off this computer. Choose a model that runs locally.";
