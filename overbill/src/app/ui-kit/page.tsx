import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { UiKitDemo } from "./demo";

export const metadata: Metadata = { robots: { index: false, follow: false }, title: "UI kit" };

/** Every reusable control on one page, for checking by eye. Hidden in production. */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <UiKitDemo />;
}
