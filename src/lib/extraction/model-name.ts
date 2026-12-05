export const DEFAULT_MODEL = "llama3.2";
/** An Ollama model name such as "mistral:7b". Anything else falls back to the default. */
export const modelName = (x: unknown): string | undefined => (typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,80}$/.test(x) ? x : undefined);
/** Ollama's cloud models ("gpt-oss:120b-cloud", "qwen3:cloud") answer through localhost but run elsewhere, so a bill must never go to one. */
export const isCloudModel = (name: string): boolean => /[:-]cloud$/i.test(name.trim().replace(/:latest$/i, ""));
export const CLOUD_REFUSED = "That is a cloud model: it would send the bill off this computer. Choose a model that runs locally.";
