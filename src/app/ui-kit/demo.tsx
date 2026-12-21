"use client";
import { useState } from "react";
import { Copy, Pencil, Share2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Accordion, AccordionItem, AccordionPanel, AccordionTrigger } from "@/components/ui/accordion";
import { Slider } from "@/components/ui/slider";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { ActionSheet } from "@/components/ui/action-sheet";
import { Modal } from "@/components/ui/modal";
import { PickerWheel } from "@/components/ui/picker-wheel";
import { AvatarStack } from "@/components/ui/avatar-stack";
import { SearchBar } from "@/components/ui/search-bar";
import { Breadcrumbs } from "@/components/ui/breadcrumbs";
import { RatingStars } from "@/components/ui/rating-stars";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const box = "grid gap-3 rounded-xl border border-border bg-card p-4";

export function UiKitDemo() {
  const [sheet, setSheet] = useState(false);
  const [modal, setModal] = useState(false);
  const [q, setQ] = useState("");
  const [month, setMonth] = useState("Jun");
  const [stars, setStars] = useState(4);
  const [on, setOn] = useState(true);
  const [last, setLast] = useState("");
  return (
    <TooltipProvider>
      <main className="mx-auto grid max-w-xl gap-5 p-4 pb-24">
        <h1 className="text-xl font-semibold">UI kit</h1>
        <section className={box}><h2 className="text-sm font-medium">Breadcrumbs</h2><Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Bills", href: "/invoices" }, { label: "Acme May invoice" }]} /></section>
        <section className={box}><h2 className="text-sm font-medium">Search bar</h2><SearchBar value={q} onChange={setQ} placeholder="Search bills and vendors" /></section>
        <section className={box}><h2 className="text-sm font-medium">Switch</h2><label className="flex items-center justify-between text-sm">Email me when a bill looks wrong<Switch checked={on} onCheckedChange={setOn} aria-label="Email alerts" /></label></section>
        <section className={box}><h2 className="text-sm font-medium">Slider</h2><Slider defaultValue={[20, 70]} aria-label="Amount range" /><Slider defaultValue={40} aria-label="Tolerance" /></section>
        <section className={box}><h2 className="text-sm font-medium">Picker wheel</h2><PickerWheel options={MONTHS} value={month} onChange={setMonth} label="Month" className="mx-auto" /></section>
        <section className={box}><h2 className="text-sm font-medium">Rating stars</h2><RatingStars value={stars} onChange={setStars} label="How was this answer" /><RatingStars value={3.6} label="Average" /></section>
        <section className={box}><h2 className="text-sm font-medium">Avatar stack</h2><AvatarStack people={[{ name: "Ana Reyes" }, { name: "Ben Ito" }, { name: "Cleo Park" }, { name: "Dev Rao" }, { name: "Eli Voss" }, { name: "Fay Lim" }]} /></section>
        <section className={box}><h2 className="text-sm font-medium">Tooltip</h2><Tooltip><TooltipTrigger render={<Button variant="outline" className="w-fit" />}>Hover or focus me</TooltipTrigger><TooltipContent>Shown on hover and keyboard focus</TooltipContent></Tooltip></section>
        <section className={box}><h2 className="text-sm font-medium">Accordion</h2>
          <Accordion><AccordionItem value="a"><AccordionTrigger>What does Overbill check?</AccordionTrigger><AccordionPanel>Prices, duplicates, fees and totals.</AccordionPanel></AccordionItem><AccordionItem value="b"><AccordionTrigger>Where is my data?</AccordionTrigger><AccordionPanel>On your device unless you turn on sync.</AccordionPanel></AccordionItem></Accordion></section>
        <section className={box}><h2 className="text-sm font-medium">Context menu</h2>
          <ContextMenu><ContextMenuTrigger className="grid h-24 place-items-center rounded-lg border border-dashed text-sm text-muted-foreground">Right-click or long-press</ContextMenuTrigger>
            <ContextMenuContent><ContextMenuItem onClick={() => setLast("Edit")}><Pencil />Edit</ContextMenuItem><ContextMenuItem onClick={() => setLast("Copy")}><Copy />Copy</ContextMenuItem><ContextMenuSeparator /><ContextMenuItem danger onClick={() => setLast("Delete")}><Trash2 />Delete</ContextMenuItem></ContextMenuContent></ContextMenu></section>
        <section className={box}><h2 className="text-sm font-medium">Action sheet and modal</h2><div className="flex gap-2"><Button variant="outline" onClick={() => setSheet(true)}>Action sheet</Button><Button variant="outline" onClick={() => setModal(true)}>Modal</Button></div>{last && <p className="text-xs text-muted-foreground">Last choice: {last}</p>}</section>
        <ActionSheet open={sheet} onOpenChange={setSheet} title="This bill" actions={[{ label: "Share", icon: Share2, onSelect: () => setLast("Share") }, { label: "Edit", icon: Pencil, onSelect: () => setLast("Edit") }, { label: "Delete", icon: Trash2, danger: true, onSelect: () => setLast("Delete") }]} />
        <Modal open={modal} onOpenChange={setModal} title="Delete this bill?" description="You can undo this for a few seconds." confirmLabel="Delete" danger onConfirm={() => setLast("Delete (modal)")} />
      </main>
    </TooltipProvider>
  );
}
