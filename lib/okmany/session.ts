// Fotózási munkamenet: a PC nyitja, az első telefon lefoglalja, a kiolvasott adat 15 percig él titkosítva.
// Hitelesítés kizárólag aláírt, HttpOnly cookie-val; a QR-kód titka csak a címsor # utáni részében utazik,
// így nem kerül szervernaplóba, és a "Kezdés" gomb egyszer cseréli cookie-ra.
import type { NextRequest, NextResponse } from "next/server"
import { SESSION_TTL_SECONDS } from "./config"
import { decryptJson, encryptJson, randomToken, readCookie, safeEqual, sha256, signCookie } from "./crypto"
import { SCAN_SLOTS, slotsForPlan, type ScanPlan, type ScanSlot, type ScannedFields } from "./slots"
import type { ScanStore } from "./store"

export type ScanRole = "pc" | "telefon"
export const SCAN_COOKIE: Record<ScanRole, string> = { pc: "okmany_pc", telefon: "okmany_telefon" }
export const STAFF_COOKIE = "okmany_munkatars"
const STAFF_TTL_SECONDS = 180 * 24 * 60 * 60

interface Meta extends ScanPlan {
  exp: number
  link: string
  /** Új QR-kódnál: a korábban már kiolvasott fotók, ezeket nem kérjük újra */
  skip: ScanSlot[]
}

export interface ScanSession {
  id: string
  plan: ScanPlan
  slots: ScanSlot[]
  expiresAt: number
  claimed: boolean
  results: Partial<Record<ScanSlot, ScannedFields>>
}

export function setScanCookie(res: NextResponse, name: string, value: string, maxAge: number): void {
  res.cookies.set(name, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/okmany",
    maxAge,
  })
}

export const remainingSlots = (plan: ScanPlan, skip: ScanSlot[]): ScanSlot[] =>
  slotsForPlan(plan).filter((s) => !skip.includes(s))

const ID_REGEX = /^[A-Za-z0-9_-]{22}$/

export async function createSession(store: ScanStore, plan: ScanPlan, skip: ScanSlot[] = [], now = Date.now()) {
  const id = randomToken(16)
  const link = randomToken(24)
  const exp = now + SESSION_TTL_SECONDS * 1000
  const meta: Meta = {
    ownerType: plan.ownerType,
    driverSameAsOwner: plan.driverSameAsOwner,
    exp,
    link: sha256(link),
    skip,
  }
  await store.create(id, { meta: JSON.stringify(meta) }, SESSION_TTL_SECONDS)
  return { id, token: `${id}.${link}`, expiresAt: exp, cookie: signCookie({ id, role: "pc", exp }) }
}

function parse(id: string, raw: Record<string, string> | null): (ScanSession & { meta: Meta; claim?: string }) | null {
  if (!raw?.meta) return null
  const meta = JSON.parse(raw.meta) as Meta
  if (meta.exp <= Date.now()) return null
  const results: ScanSession["results"] = {}
  for (const slot of SCAN_SLOTS) {
    const value = raw[`r:${slot}`]
    const fields = value ? decryptJson<ScannedFields>(value, `${id}:${slot}`) : null
    if (fields) results[slot] = fields
  }
  const plan: ScanPlan = { ownerType: meta.ownerType, driverSameAsOwner: meta.driverSameAsOwner }
  return { id, plan, slots: remainingSlots(plan, meta.skip), expiresAt: meta.exp, claimed: !!raw.claim, results, meta, claim: raw.claim }
}

/** A cookie-hoz tartozó élő munkamenet, vagy null. A telefon cookie-ja csak akkor jó, ha ő foglalta le. */
export async function sessionFromRequest(store: ScanStore, req: NextRequest, role: ScanRole): Promise<ScanSession | null> {
  const data = readCookie(req.cookies.get(SCAN_COOKIE[role])?.value)
  if (!data || data.role !== role || typeof data.id !== "string" || !ID_REGEX.test(data.id)) return null
  const session = parse(data.id, await store.getAll(data.id))
  if (!session) return null
  if (role === "telefon" && !(typeof data.claim === "string" && session.claim && safeEqual(session.claim, sha256(data.claim)))) {
    return null
  }
  return session
}

export type ClaimResult = { ok: true; session: ScanSession; cookie: string; maxAge: number } | { ok: false; code: "LEJART" | "FOGLALT" }

/** Az első telefon lefoglalja a munkamenetet; ugyanaz a telefon újra megnyithatja, más nem. */
export async function claimSession(store: ScanStore, req: NextRequest, token: string): Promise<ClaimResult> {
  const [id, link] = token.split(".")
  if (!id || !link || !ID_REGEX.test(id)) return { ok: false, code: "LEJART" }
  const session = parse(id, await store.getAll(id))
  if (!session || !safeEqual(session.meta.link, sha256(link))) return { ok: false, code: "LEJART" }

  const existing = readCookie(req.cookies.get(SCAN_COOKIE.telefon)?.value)
  const secret = existing?.id === id && typeof existing.claim === "string" ? existing.claim : randomToken(24)
  const owner = await store.setOnce(id, "claim", sha256(secret))
  if (!owner) return { ok: false, code: "LEJART" }
  if (!safeEqual(owner, sha256(secret))) return { ok: false, code: "FOGLALT" }
  return {
    ok: true,
    session: { ...session, claimed: true },
    cookie: signCookie({ id, role: "telefon", claim: secret, exp: session.expiresAt }),
    maxAge: Math.max(1, Math.ceil((session.expiresAt - Date.now()) / 1000)),
  }
}

export function saveResult(store: ScanStore, id: string, slot: ScanSlot, fields: ScannedFields): Promise<boolean> {
  return store.setIfAlive(id, `r:${slot}`, encryptJson(fields, `${id}:${slot}`))
}

// --- Munkatársi eszköz (OKMANY_ENABLED=munkatars): a műhely gépe egyszer, kóddal azonosítja magát ---

export function staffCookie(): { value: string; maxAge: number } {
  const code = process.env.OKMANY_STAFF_CODE ?? ""
  return {
    value: signCookie({ role: "munkatars", code: sha256(code), exp: Date.now() + STAFF_TTL_SECONDS * 1000 }),
    maxAge: STAFF_TTL_SECONDS,
  }
}

/** A kód cseréje minden korábban azonosított eszközt kizár. */
export function isStaffDevice(req: NextRequest): boolean {
  const code = process.env.OKMANY_STAFF_CODE ?? ""
  const data = readCookie(req.cookies.get(STAFF_COOKIE)?.value)
  return code.length >= 8 && data?.role === "munkatars" && typeof data.code === "string" && safeEqual(data.code, sha256(code))
}
