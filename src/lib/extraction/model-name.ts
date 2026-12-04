export const DEFAULT_MODEL = "llama3.2";
/** An Ollama model name such as "mistral:7b". Anything else falls back to the default. */
export const modelName = (x: unknown): string | undefined => (typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,80}$/.test(x) ? x : undefined);
