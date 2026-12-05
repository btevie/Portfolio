import type { Invoice, Vendor, VendorCategory } from "./types";

/** A vendor nobody has categorised is shown as Medical once one of its bills is marked medical. A chosen category always wins. */
export function vendorCategory(vendor: Vendor, invoices: Invoice[]): VendorCategory {
  return vendor.category === "Other" && invoices.some((i) => i.vendorId === vendor.id && i.medical) ? "Medical" : vendor.category;
}
