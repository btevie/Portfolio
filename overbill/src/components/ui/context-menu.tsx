"use client"

import { ContextMenu as C } from "@base-ui/react/context-menu"
import { cn } from "@/lib/cn"

/** Right-click on a laptop, long-press on a phone. */
export const ContextMenu = C.Root
export function ContextMenuTrigger({ className, ...props }: C.Trigger.Props) {
  return <C.Trigger data-slot="context-menu-trigger" className={cn("select-none [-webkit-touch-callout:none]", className)} {...props} />
}

export function ContextMenuContent({ className, children, ...props }: C.Popup.Props) {
  return (
    <C.Portal>
      <C.Positioner className="isolate z-50">
        <C.Popup data-slot="context-menu-content" className={cn("min-w-44 origin-(--transform-origin) rounded-xl border border-border bg-popover p-1 text-sm text-popover-foreground shadow-(--shadow-pop) focus-visible:outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0", className)} {...props}>
          {children}
        </C.Popup>
      </C.Positioner>
    </C.Portal>
  )
}

export function ContextMenuItem({ className, danger, ...props }: C.Item.Props & { danger?: boolean }) {
  return <C.Item data-slot="context-menu-item" className={cn("flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 outline-none select-none data-highlighted:bg-muted data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0", danger && "text-destructive", className)} {...props} />
}

export function ContextMenuSeparator({ className, ...props }: C.Separator.Props) {
  return <C.Separator className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />
}
