"use client"

import { Accordion as A } from "@base-ui/react/accordion"
import { ChevronDownIcon } from "lucide-react"
import { cn } from "@/lib/cn"

/** Stacked sections that open one at a time (or several with `multiple`). */
export function Accordion({ className, ...props }: A.Root.Props) {
  return <A.Root data-slot="accordion" className={cn("w-full divide-y divide-border rounded-xl border border-border bg-card", className)} {...props} />
}

export function AccordionItem({ className, ...props }: A.Item.Props) {
  return <A.Item data-slot="accordion-item" className={cn("group/acc", className)} {...props} />
}

export function AccordionTrigger({ className, children, ...props }: A.Trigger.Props) {
  return (
    <A.Header className="m-0">
      <A.Trigger
        data-slot="accordion-trigger"
        className={cn("flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left text-sm font-medium outline-none transition-colors hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 [&[data-panel-open]>svg]:rotate-180", className)}
        {...props}
      >
        {children}
        <ChevronDownIcon aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform duration-200" />
      </A.Trigger>
    </A.Header>
  )
}

export function AccordionPanel({ className, children, ...props }: A.Panel.Props) {
  return (
    <A.Panel data-slot="accordion-panel" className="h-(--accordion-panel-height) overflow-hidden text-sm text-muted-foreground transition-[height] duration-200 ease-out data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none" {...props}>
      <div className={cn("px-4 pb-4", className)}>{children}</div>
    </A.Panel>
  )
}
