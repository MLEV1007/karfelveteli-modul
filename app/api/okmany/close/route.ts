import type { NextRequest } from "next/server"
import { activeStore, badOrigin, guarded, scanError, scanJson } from "@/lib/okmany/http"
import { SCAN_COOKIE, sessionFromRequest, setScanCookie } from "@/lib/okmany/session"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

/** Jóváhagyás vagy kilépés után a munkamenet és minden kiolvasott adat azonnal törlődik. */
export const POST = guarded("close", async (req: NextRequest) => {
  const store = activeStore()
  if (!store) return scanError("SZUNETEL", 503)
  const denied = badOrigin(req)
  if (denied) return denied
  const session = await sessionFromRequest(store, req, "pc")
  if (session) await store.remove(session.id)
  const res = scanJson({ ok: true })
  setScanCookie(res, SCAN_COOKIE.pc, "", 0)
  return res
})
