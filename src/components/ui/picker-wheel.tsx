"use client"

import { useEffect, useId, useRef } from "react"
import { cn } from "@/lib/cn"

const ROW = 40

/**
 * Scroll-to-choose wheel (like a phone date picker). Snaps to a row; arrow keys, Home and End also work.
 * Controlled: pass `value` and `onChange`.
 */
export function PickerWheel<T extends string | number>({ options, value, onChange, label, format = String, className }: {
  options: readonly T[]; value: T; onChange: (v: T) => void; label: string; format?: (v: T) => string; className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const id = useId()
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null)
  const index = Math.max(0, options.indexOf(value))
  // The timer reads the latest props, and a change of options or value drops any pending pick made from older ones.
  const latest = useRef({ options, value, onChange })
  useEffect(() => { latest.current = { options, value, onChange }; if (settle.current) { clearTimeout(settle.current); settle.current = null } }, [options, value, onChange])

  useEffect(() => {
    const el = ref.current
    if (el && Math.abs(el.scrollTop - index * ROW) > 1) el.scrollTo({ top: index * ROW, behavior: "smooth" })
  }, [index])
  useEffect(() => () => { if (settle.current) clearTimeout(settle.current) }, [])

  const onScroll = () => {
    if (settle.current) clearTimeout(settle.current)
    settle.current = setTimeout(() => {
      const el = ref.current
      if (!el) return
      const { options: o, value: v, onChange: change } = latest.current
      const i = Math.min(o.length - 1, Math.max(0, Math.round(el.scrollTop / ROW)))
      if (o[i] !== v) change(o[i])
    }, 90)
  }
  const step = (d: number) => onChange(options[Math.min(options.length - 1, Math.max(0, index + d))])

  return (
    <div className={cn("relative w-28", className)} style={{ height: ROW * 5 }}>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2 z-10 -translate-y-1/2 rounded-lg bg-muted/70" style={{ height: ROW }} />
      <div aria-hidden className="pointer-events-none absolute inset-0 z-20 bg-gradient-to-b from-background via-transparent to-background" />
      <div
        ref={ref} role="listbox" tabIndex={0} aria-label={label} aria-activedescendant={`${id}-${index}`}
        onScroll={onScroll}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); step(1) }
          else if (e.key === "ArrowUp") { e.preventDefault(); step(-1) }
          else if (e.key === "Home") { e.preventDefault(); onChange(options[0]) }
          else if (e.key === "End") { e.preventDefault(); onChange(options[options.length - 1]) }
        }}
        className="relative z-0 h-full snap-y snap-mandatory overflow-y-auto overscroll-contain rounded-lg outline-none [scrollbar-width:none] focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-scrollbar]:hidden"
        style={{ paddingBlock: ROW * 2 }}
      >
        {options.map((o, i) => (
          <div key={String(o)} id={`${id}-${i}`} role="option" aria-selected={i === index}
            onClick={() => onChange(o)}
            className={cn("flex cursor-pointer snap-center items-center justify-center text-base tabular-nums transition-colors", i === index ? "font-semibold text-foreground" : "text-muted-foreground")}
            style={{ height: ROW }}>
            {format(o)}
          </div>
        ))}
      </div>
    </div>
  )
}
