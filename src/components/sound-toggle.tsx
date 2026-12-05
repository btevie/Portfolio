"use client";
import { Volume2, VolumeX } from "lucide-react";
import { play, setSound, useSound } from "@/lib/sound";
import { cn } from "@/lib/cn";

export function SoundToggle({ className }: { className?: string }) {
  const on = useSound();
  return (
    <button type="button" aria-pressed={on} aria-label="Sounds" title={on ? "Sounds are on" : "Sounds are off"} onClick={() => { setSound(!on); play("tick"); }}
      className={cn("detent grid size-10 shrink-0 cursor-pointer place-items-center rounded-full outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring", className)}>
      {on ? <Volume2 className="size-[18px]" aria-hidden /> : <VolumeX className="size-[18px]" aria-hidden />}
    </button>
  );
}
