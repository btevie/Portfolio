"use client";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { isSeoPath } from "@/lib/seo/routes";

// Loaded on demand so the search pages never download the app, its data store or the checking engine.
const AppFrame = dynamic(() => import("@/components/app-frame"));

export function AppChrome({ children }: { children: ReactNode }) {
  return isSeoPath(usePathname()) ? <>{children}</> : <AppFrame>{children}</AppFrame>;
}
