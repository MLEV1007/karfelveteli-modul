import type { NextRequest } from "next/server"
import { z } from "zod"
import { readBodyLimited } from "@/lib/bodyLimit"
import { enforceOkmanyRateLimit } from "@/lib/ratelimit"
import { safeEqual, sha256 } from "@/lib/okmany/crypto"
import { activeStore, badOrigin, guarded, scanError, scanJson } from "@/lib/okmany/http"
import { STAFF_COOKIE, setScanCookie, staffCookie } from "@/lib/okmany/session"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const schema = z.object({ kod: z.string().min(1).max(200) }).strict()

/** A műhely eszközének egyszeri azonosítása (belső indulás: OKMANY_ENABLED=munkatars). */
export const POST = guarded("munkatars", async (req: NextRequest) => {
  if (!activeStore()) return scanError("SZUNETEL", 503)
  const denied = badOrigin(req) ?? (await enforceOkmanyRateLimit(req, "staff"))
  if (denied) return denied
  const expected = process.env.OKMANY_STAFF_CODE ?? ""
  let kod = ""
  try {
    kod = schema.parse(JSON.parse(new TextDecoder().decode(await readBodyLimited(req, 1024)))).kod
  } catch {
    return scanError("ERVENYTELEN", 400)
  }
  if (expected.length < 8 || !safeEqual(sha256(kod.trim()), sha256(expected))) {
    return scanJson({ code: "ERVENYTELEN", error: "Hibás kód." }, 401)
  }
  const cookie = staffCookie()
  const res = scanJson({ ok: true })
  setScanCookie(res, STAFF_COOKIE, cookie.value, cookie.maxAge)
  return res
})
