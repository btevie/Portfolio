"use client"

import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

/** Centred pop-up (a bottom card on phones) with a title, some text and up to two buttons. */
export function Modal({ open, onOpenChange, title, description, children, confirmLabel = "OK", onConfirm, cancelLabel = "Cancel", danger }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: ReactNode; description?: ReactNode; children?: ReactNode
  confirmLabel?: string; onConfirm?: () => void; cancelLabel?: string | null; danger?: boolean
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
        <DialogFooter>
          {cancelLabel && <Button variant="outline" onClick={() => onOpenChange(false)}>{cancelLabel}</Button>}
          <Button variant={danger ? "destructive" : "default"} onClick={() => { onConfirm?.(); onOpenChange(false) }}>{confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
