import { isMedicalText } from "../medical-text";

/** Conservative extra screen on top of isMedicalText: any health-flavoured wording keeps the document away from the AI reader. */
export const looksHealthRelated = (t: string) => isMedicalText(t) || /\b(health|medical|medic\w*|insurance claim|co-?pay|deductible|dental|dentist|doctor|physician|hospital|nurse|therap\w*|vaccin\w*|symptom\w*|gezondheid\w*|zorg\w*|eigen risico|dbc|declaratie|arts|specialist|ggz|psycholog\w*|optic\w*|brillen|ziekte\w*)\b/i.test(t);
