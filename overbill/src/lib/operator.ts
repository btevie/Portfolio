/** Who runs Overbill. Fill these in before launch: the Terms say they are a draft, and nothing is on sale, while any of them is empty. */
export const OPERATOR = { legalName: "", registrationNumber: "", registeredAddress: "", noticeAddress: "" };
export const operatorComplete = () => Object.values(OPERATOR).every((v) => v.trim() !== "");
