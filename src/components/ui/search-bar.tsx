"use client"

import { useRef } from "react"
import { SearchIcon, XIcon } from "lucide-react"
import { cn } from "@/lib/cn"

/** Search field with a magnifier and a clear button. Controlled; Escape clears it. */
export function SearchBar({ value, onChange, placeholder = "Search", label = "Search", onSubmit, className, autoFocus }: {
  value: string; onChange: (v: string) => void; placeholder?: string; label?: string; onSubmit?: (v: string) => void; className?: string; autoFocus?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <form role="search" onSubmit={(e) => { e.preventDefault(); onSubmit?.(value) }} className={cn("relative flex w-full items-center", className)}>
      <SearchIcon aria-hidden className="pointer-events-none absolute left-3.5 size-4 text-muted-foreground" />
      <input
        ref={ref} type="search" enterKeyHint="search" autoComplete="off" autoFocus={autoFocus}
        aria-label={label} placeholder={placeholder} value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape" && value) { e.preventDefault(); onChange("") } }}
        className="h-11 w-full rounded-full border border-border bg-background pr-10 pl-10 text-sm outline-none transition-shadow placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30 [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button type="button" aria-label="Clear search" onClick={() => { onChange(""); ref.current?.focus() }} className="absolute right-1.5 grid size-8 cursor-pointer place-items-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
          <XIcon aria-hidden className="size-4" />
        </button>
      )}
    </form>
  )
}
