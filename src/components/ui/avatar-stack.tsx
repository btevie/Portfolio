import { Avatar } from "@/components/avatar"
import { cn } from "@/lib/cn"

export type StackPerson = { name?: string; email?: string; picture?: string }

/** Overlapping avatars with a "+N" chip when there are more than `max`. */
export function AvatarStack({ people, max = 4, size = 32, className }: { people: StackPerson[]; max?: number; size?: number; className?: string }) {
  const shown = people.slice(0, max)
  const extra = people.length - shown.length
  const ring = "ring-2 ring-background"
  return (
    <div role="group" aria-label={`${people.length} ${people.length === 1 ? "person" : "people"}`} className={cn("flex items-center", className)}>
      {shown.map((p, i) => (
        <Avatar key={`${p.email ?? p.name ?? "p"}-${i}`} {...p} size={size} className={cn(ring, i > 0 && "-ml-2")} />
      ))}
      {extra > 0 && (
        <span className={cn("-ml-2 grid shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold text-muted-foreground", ring)} style={{ width: size, height: size }}>+{extra}</span>
      )}
    </div>
  )
}
