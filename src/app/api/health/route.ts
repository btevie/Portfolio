import { NextResponse } from "next/server";

/** For a host or uptime monitor: the server is up and answering. It reads nothing and says nothing about users or data. */
export const dynamic = "force-dynamic";
export function GET() { return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } }); }
