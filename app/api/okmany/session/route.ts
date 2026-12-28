import type { NextRequest } from "next/server"
import { z } from "zod"
import { readBodyLimited } from "@/lib/bodyLimit"
import { OWNER_TYPE_VALUES } from "@/lib/ownerType"
import { enforceOkmanyRateLimit } from "@/lib/ratelimit"
import { SESSION_TTL_SECONDS } from "@/lib/okmany/config"
import { PAUSE_FLAG, activeStore, badOrigin, dayKey, guarded, mayStart, scanError, scanJson } from "@/lib/okmany/http"
import { SCAN_COOKIE, createSession, remainingSlots, sessionFromRequest, setScanCookie } from "@/lib/okmany/session"
import { SCAN_SLOTS } from "@/lib/okmany/slots"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

// A hozzájárulás szerveren is kötelező: enélkül nem nyílik munkamenet, így fotó sem küldhető.
const startSchema = z
  .object({
    ownerType: z.enum(OWNER_TYPE_VALUES),
    driverSameAsOwner: z.boolean(),
    consent: z.literal(true),
    done: z.array(z.enum(SCAN_SLOTS)).max(SCAN_SLOTS.length).default([]),
  })
  .strict()

/** Megjelenhet-e a fotós kitöltés kártyája ezen az eszközön. */
export const GET = guarded("session", async (req: NextRequest) => {
  const store = activeStore()
  if (!store || !mayStart(req)) return scanJson({ available: false })
  return scanJson({ available: !(await store.hasFlag(PAUSE_FLAG)) && !(await store.hasFlag(`${dayKey()}:betelt`)) })
})

export const POST = guarded("session", async (req: NextRequest) => {
  const store = activeStore()
  if (!store || !mayStart(req)) return scanError("SZUNETEL", 503)
  const denied = badOrigin(req) ?? (await enforceOkmanyRateLimit(req, "start"))
  if (denied) return denied
  if (await store.hasFlag(PAUSE_FLAG)) return scanError("SZUNETEL", 503)

  let body: unknown
  try {
    body = JSON.parse(new TextDecoder().decode(await readBodyLimited(req, 2048)))
  } catch {
    return scanError("ERVENYTELEN", 400)
  }
  const parsed = startSchema.safeParse(body)
  if (!parsed.success) return scanError("ERVENYTELEN", 400)

  // Új QR-kód kérésekor a régi munkamenet azonnal megszűnik
  const previous = await sessionFromRequest(store, req, "pc")
  if (previous) await store.remove(previous.id)

  const plan = { ownerType: parsed.data.ownerType, driverSameAsOwner: parsed.data.driverSameAsOwner }
  const created = await createSession(store, plan, parsed.data.done)
  const res = scanJson({
    token: created.token,
    expiresAt: created.expiresAt,
    now: Date.now(),
    slots: remainingSlots(plan, parsed.data.done),
  })
  setScanCookie(res, SCAN_COOKIE.pc, created.cookie, SESSION_TTL_SECONDS)
  return res
})
