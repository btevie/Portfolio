"use client"

import { Slider as S } from "@base-ui/react/slider"
import { cn } from "@/lib/cn"

/** Drag or use arrow keys. Pass one number for a single thumb, or two for a range. */
export function Slider({ className, value, defaultValue, ...props }: S.Root.Props) {
  const name = props["aria-label"]
  const v = value ?? defaultValue
  const thumbs = Array.isArray(v) ? v.length : 1
  return (
    <S.Root data-slot="slider" value={value} defaultValue={defaultValue} className={(state) => cn("w-full touch-none select-none", typeof className === "function" ? className(state) : className)} {...props}>
      <S.Control className="flex h-11 w-full cursor-pointer items-center">
        <S.Track className="h-1.5 w-full rounded-full bg-input">
          <S.Indicator className="rounded-full bg-primary" />
          {Array.from({ length: thumbs }, (_, i) => (
            <S.Thumb key={i} index={thumbs > 1 ? i : undefined} aria-label={name ? (thumbs > 1 ? `${name} ${i === 0 ? "minimum" : "maximum"}` : name) : undefined} className="size-5 rounded-full border border-border bg-background shadow-sm outline-none transition-[box-shadow,transform] has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50 focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-110 data-dragging:scale-110" />
          ))}
        </S.Track>
      </S.Control>
    </S.Root>
  )
}
