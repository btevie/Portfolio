"use client";
import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";

export default function VendorsError({ retry }: { error: Error; retry: () => void }) {
  return (
    <Card>
      <Empty>
        <EmptyHeader><EmptyMedia variant="icon"><TriangleAlert /></EmptyMedia><EmptyTitle>Couldn&apos;t load vendors</EmptyTitle><EmptyDescription>Something went wrong reading your vendor data. Your invoices are stored in this browser and haven&apos;t been changed.</EmptyDescription></EmptyHeader>
        <EmptyContent className="flex-row justify-center"><Button onClick={() => retry()}>Try again</Button><Button variant="outline" nativeButton={false} render={<Link href="/dashboard" />}>Go to dashboard</Button></EmptyContent>
      </Empty>
    </Card>
  );
}
