/* The file types intake takes. Kept apart from the converters so the landing page can use it without loading them. */
export const SHEET_EXT = ["xlsx", "xlsm", "xls", "ods", "tsv"] as const;
export const STATEMENT_EXT = ["ofx", "qbo", "qif", "sta", "mt940", "940"] as const;
export const DOCUMENT_EXT = ["docx", "rtf", "txt", "html", "htm"] as const;
export const IMAGE_EXT = ["png", "jpg", "jpeg", "webp", "heic", "heif", "tif", "tiff", "bmp"] as const;
export const INTAKE_EXT = ["pdf", "csv", "xml", "eml", "msg", "zip", ...SHEET_EXT, ...STATEMENT_EXT, ...DOCUMENT_EXT, ...IMAGE_EXT] as const;
/** For the file picker. */
export const INTAKE_ACCEPT = INTAKE_EXT.map((e) => `.${e}`).join(",");
