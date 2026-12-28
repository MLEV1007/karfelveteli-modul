import type { NextRequest } from "next/server"
import { z } from "zod"
import { readBodyLimited } from "@/lib/bodyLimit"
import { enforceOkmanyRateLimit } from "@/lib/ratelimit"
import { activeStore, badOrigin, guarded, scanError, scanJson } from "@/lib/okmany/http"
import { SCAN_COOKIE, claimSession, setScanCookie } from "@/lib/okmany/session"
import type { ScanSlot } from "@/lib/okmany/slots"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const claimSchema = z.object({ token: z.string().max(100).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/) }).strict()

/** A QR-kód titkának egyszeri cseréje a telefon saját cookie-jára. */
export const POST = guarded("claim", async (req: NextRequest) => {
  const store = activeStore()
  if (!store) return scanError("SZUNETEL", 503)
  const denied = badOrigin(req) ?? (await enforceOkmanyRateLimit(req, "claim"))
  if (denied) return denied

  let body: unknown
  try {
    body = JSON.parse(new TextDecoder().decode(await readBodyLimited(req, 1024)))
  } catch {
    return scanError("ERVENYTELEN", 400)
  }
  const parsed = claimSchema.safeParse(body)
  if (!parsed.success) return scanError("LEJART", 410)

  const result = await claimSession(store, req, parsed.data.token)
  if (!result.ok) return scanError(result.code, result.code === "FOGLALT" ? 409 : 410)
  const res = scanJson({
    slots: result.session.slots,
    done: Object.keys(result.session.results) as ScanSlot[],
    expiresAt: result.session.expiresAt,
    now: Date.now(),
  })
  setScanCookie(res, SCAN_COOKIE.telefon, result.cookie, result.maxAge)
  return res
})
