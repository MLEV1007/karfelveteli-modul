// Kliens-oldali hívások az /api/okmany/* végpontokhoz.
import { SCAN_ERROR_MESSAGES, type ScanErrorCode, type ScanPlan, type ScanSlot } from "@/lib/okmany/slots"
import type { SlotResults } from "@/lib/okmany/merge"

export type ScanRole = "pc" | "telefon"

export interface ApiFailure {
  ok: false
  code: ScanErrorCode | "HALOZAT"
  message: string
  alternative?: ScanSlot
}
export type ApiResult<T> = ({ ok: true } & T) | ApiFailure

const OFFLINE: ApiFailure = {
  ok: false,
  code: "HALOZAT",
  message: "Nincs kapcsolat. A fotó megmaradt, próbálja újra, ha van internet.",
}

async function call<T>(url: string, init: RequestInit, timeoutMs = 15_000): Promise<ApiResult<T>> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { cache: "no-store", ...init, signal: controller.signal })
    const data = await res.json().catch(() => null)
    if (res.ok && data) return { ...data, ok: true }
    const code: ScanErrorCode =
      typeof data?.code === "string" && data.code in SCAN_ERROR_MESSAGES
        ? data.code
        : res.status === 429
          ? "TUL_SOK_KERES"
          : res.status === 413
            ? "TUL_NAGY"
            : "SZOLGALTATAS"
    return {
      ok: false,
      code,
      message: typeof data?.error === "string" ? data.error : SCAN_ERROR_MESSAGES[code],
      alternative: data?.alternative,
    }
  } catch {
    return OFFLINE
  } finally {
    clearTimeout(timer)
  }
}

const postJson = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
})

interface Timed {
  expiresAt: number
  now: number
}
// A szerver és az eszköz órája eltérhet: a lejáratot helyi időre számoljuk át
const localize = <T extends Timed>(r: ApiResult<T>): ApiResult<T> =>
  r.ok ? { ...r, expiresAt: Date.now() + (r.expiresAt - r.now) } : r

export const checkAvailable = async (): Promise<boolean> => {
  const r = await call<{ available: boolean }>("/api/okmany/session", {})
  return r.ok && r.available === true
}

export const startSession = async (plan: ScanPlan, done: ScanSlot[]) =>
  localize(
    await call<Timed & { token: string; slots: ScanSlot[] }>("/api/okmany/session", postJson({ ...plan, done, consent: true }))
  )

export const claimSession = async (token: string) =>
  localize(await call<Timed & { slots: ScanSlot[]; done: ScanSlot[] }>("/api/okmany/claim", postJson({ token })))

export const fetchStatus = async (role: ScanRole) =>
  localize(
    await call<Timed & { slots: ScanSlot[]; done: ScanSlot[]; claimed?: boolean; results?: SlotResults }>(
      `/api/okmany/status?szerep=${role}`,
      {}
    )
  )

export const sendPhoto = (role: ScanRole, slot: ScanSlot, photo: Blob) =>
  call<{ found: number }>(
    `/api/okmany/scan?szerep=${role}&foto=${slot}`,
    { method: "POST", headers: { "Content-Type": photo.type || "application/octet-stream" }, body: photo },
    60_000
  )

/** A munkamenet azonnali törlése a szerveren; oldalelhagyáskor is kiküldhető. */
export const closeSession = () => {
  void fetch("/api/okmany/close", { method: "POST", keepalive: true }).catch(() => {})
}
