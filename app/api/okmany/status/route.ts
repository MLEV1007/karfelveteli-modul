import type { NextRequest } from "next/server"
import { activeStore, guarded, scanError, scanJson } from "@/lib/okmany/http"
import { sessionFromRequest } from "@/lib/okmany/session"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

/** A PC megkapja a kiolvasott adatokat; a telefon csak azt, hogy melyik fotó van kész. */
export const GET = guarded("status", async (req: NextRequest) => {
  const store = activeStore()
  if (!store) return scanError("SZUNETEL", 503)
  const role = req.nextUrl.searchParams.get("szerep") === "telefon" ? "telefon" : "pc"
  const session = await sessionFromRequest(store, req, role)
  if (!session) return scanError("LEJART", 410)
  return scanJson({
    slots: session.slots,
    done: Object.keys(session.results),
    expiresAt: session.expiresAt,
    now: Date.now(),
    ...(role === "pc" ? { claimed: session.claimed, results: session.results } : {}),
  })
})
