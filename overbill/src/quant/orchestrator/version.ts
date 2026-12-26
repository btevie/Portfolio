import { ENGINE_VERSION } from "@/lib/quant/provenance";
import quant from "./quant-version.json";

/** Part of every cache key, so a new rule engine or new quant maths leaves earlier stored results unused. */
export const QUANT_ENGINE_VERSION = `${ENGINE_VERSION}+q${quant.version}`;
