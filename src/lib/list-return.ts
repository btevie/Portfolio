/**
 * Where the Bills list was last left (filters, sort, page), so "back" from a bill returns there. Kept in memory only.
 * The query string it holds is the one already in the address bar: tags, categories and vendors appear as refs, never as words.
 */
let query = "";

export function rememberBillsList(search: string) { query = search; }
export const billsListHref = () => (query ? `/invoices?${query}` : "/invoices");
