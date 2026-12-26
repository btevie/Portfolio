"use client"

import { useRef, useState } from "react"
import { StarIcon } from "lucide-react"
import { cn } from "@/lib/cn"

/** 1–5 stars. Give `onChange` to let people pick; leave it off to just show a score (halves round down visually to fill). */
export function RatingStars({ value, onChange, max = 5, size = 20, label = "Rating", className }: {
  value: number; onChange?: (v: number) => void; max?: number; size?: number; label?: string; className?: string
}) {
  const [hover, setHover] = useState(0)
  const group = useRef<HTMLDivElement>(null)
  const pick = (n: number) => { onChange?.(n); requestAnimationFrame(() => group.current?.querySelectorAll<HTMLElement>("[role=radio]")[n - 1]?.focus()) }
  const shown = hover || value
  if (!onChange) {
    return (
      <span role="img" aria-label={`${label}: ${value} out of ${max}`} className={cn("inline-flex gap-0.5", className)}>
        {Array.from({ length: max }, (_, i) => (
          <StarIcon key={i} aria-hidden width={size} height={size} className={i < Math.ceil(value - 0.5) ? "fill-warn text-warn" : "text-muted-foreground/40"} />
        ))}
      </span>
    )
  }
  return (
    <div ref={group} role="radiogroup" aria-label={label} onMouseLeave={() => setHover(0)} className={cn("inline-flex", className)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); pick(Math.min(max, value + 1)) }
        else if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); pick(Math.max(1, value - 1)) }
      }}>
      {Array.from({ length: max }, (_, i) => {
        const n = i + 1
        return (
          <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} ${n === 1 ? "star" : "stars"}`}
            tabIndex={value === n || (value === 0 && n === 1) ? 0 : -1}
            onMouseEnter={() => setHover(n)} onClick={() => onChange(n)}
            className="grid size-11 cursor-pointer place-items-center rounded-full outline-none transition-transform focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-90">
            <StarIcon aria-hidden width={size} height={size} className={cn("transition-colors", n <= shown ? "fill-warn text-warn" : "text-muted-foreground/40")} />
          </button>
        )
      })}
    </div>
  )
}
