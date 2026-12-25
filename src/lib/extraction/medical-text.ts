import { DUTCH_CARE, looksMedical } from "../medical";

/** True when this text looks like a health document. Those never go to the AI reader. */
export const isMedicalText = (text: string): boolean => looksMedical("", [text]) || DUTCH_CARE.test(text) || /\b(patient|diagnos\w*|cpt|icd-?10|explanation of benefits|eob|ziekenhuis|zorgverzekering|huisarts|tandarts|hba1c|prescription|rx|dosage|lab\s+results?|blood\s+(?:test|work|pressure)|radiology|pharmacy|apotheek|medicijn\w*|recept|clinic|klinik|physio\w*|fysio\w*|insulin|surgery|operatie|metformin|ziekenhuis)\b|\b\d+\s?mg\b\b/i.test(text);

