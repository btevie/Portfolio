"use client"

import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import { Dialog } from "@base-ui/react/dialog"
import { cn } from "@/lib/cn"

export type ActionSheetAction = { label: string; icon?: LucideIcon; danger?: boolean; disabled?: boolean; onSelect: () => void }

/**
 * Phone-style list of choices that slides up from the bottom, with a separate Cancel button.
 * On a laptop it sits centred at the bottom as a narrow card.
 */
export function ActionSheet({ open, onOpenChange, title, description, actions, cancelLabel = "Cancel" }: {
  open: boolean; onOpenChange: (open: boolean) => void; title?: ReactNode; description?: ReactNode; actions: ActionSheetAction[]; cancelLabel?: string
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 dark:bg-black/75" />
        <Dialog.Popup data-slot="action-sheet" aria-label={title ? undefined : "Actions"} className="fixed inset-x-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md flex-col gap-2 focus-visible:outline-none transition duration-200 ease-(--ease-spring) data-ending-style:translate-y-8 data-ending-style:opacity-0 data-starting-style:translate-y-8 data-starting-style:opacity-0">
          <div className="overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-(--shadow-pop)">
            {(title || description) && (
              <div className="border-b border-border px-4 py-3 text-center">
                {title && <Dialog.Title className="text-sm font-medium">{title}</Dialog.Title>}
                {description && <Dialog.Description className="mt-0.5 text-xs text-muted-foreground">{description}</Dialog.Description>}
              </div>
            )}
            <ul className="divide-y divide-border">
              {actions.map(({ label, icon: Icon, danger, disabled, onSelect }) => (
                <li key={label}>
                  <button type="button" disabled={disabled} onClick={() => { onOpenChange(false); onSelect() }}
                    className={cn("flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 px-4 text-[0.95rem] outline-none transition-colors hover:bg-muted focus-visible:bg-muted disabled:pointer-events-none disabled:opacity-50", danger && "text-destructive")}>
                    {Icon && <Icon aria-hidden className="size-4" />}{label}
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <Dialog.Close className="min-h-12 w-full cursor-pointer rounded-2xl border border-border bg-popover text-[0.95rem] font-semibold shadow-(--shadow-pop) outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">{cancelLabel}</Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
