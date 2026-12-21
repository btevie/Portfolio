import Link from "next/link"
import { ChevronRightIcon } from "lucide-react"
import { cn } from "@/lib/cn"

export type Crumb = { label: string; href?: string }

/** "Home › Bills › This bill". The last item is the current page and is not a link. */
export function Breadcrumbs({ items, className }: { items: Crumb[]; className?: string }) {
  return (
    <nav aria-label="Breadcrumb" className={className}>
      <ol className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        {items.map((c, i) => {
          const last = i === items.length - 1
          return (
            <li key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-1">
              {last || !c.href
                ? <span aria-current={last ? "page" : undefined} className={cn("truncate", last && "font-medium text-foreground")}>{c.label}</span>
                : <Link href={c.href} className="truncate rounded outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">{c.label}</Link>}
              {!last && <ChevronRightIcon aria-hidden className="size-3.5 shrink-0" />}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
