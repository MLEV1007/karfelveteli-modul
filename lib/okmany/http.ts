// Az /api/okmany/* végpontok közös kapuja: kikapcsolás, jogosultság, Origin-ellenőrzés, no-store válaszok.
import { NextResponse, type NextRequest } from "next/server"
import { checkMutationOrigin } from "../adminCsrf"
import { isConfigured, scanAudience } from "./config"
import { isStaffDevice } from "./session"
import { SCAN_ERROR_MESSAGES, type ScanErrorCode } from "./slots"
import { getScanStore, type ScanStore } from "./store"

export const PAUSE_FLAG = "szunet"
export const dayKey = (now = new Date()) => `nap:${now.toISOString().slice(0, 10)}`

const NO_STORE = { "Cache-Control": "no-store" }

export const scanJson = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE })

export const scanError = (code: ScanErrorCode, status: number, extra: Record<string, unknown> = {}) =>
  scanJson({ code, error: SCAN_ERROR_MESSAGES[code], ...extra }, status)

/** Elérhető-e a funkció egyáltalán (kapcsoló, titkok, tár). */
export function activeStore(): ScanStore | null {
  return scanAudience() !== "ki" && isConfigured() ? getScanStore() : null
}

/** Új munkamenetet indíthat-e ez a böngésző. A telefonnak nem kell munkatársi eszköznek lennie. */
export function mayStart(req: NextRequest): boolean {
  return scanAudience() === "mindenki" || (scanAudience() === "munkatars" && isStaffDevice(req))
}

export function badOrigin(req: NextRequest): NextResponse | null {
  return checkMutationOrigin(req.method, req.headers, process.env.NEXT_PUBLIC_APP_URL)
    ? null
    : scanError("ERVENYTELEN", 403)
}

/** Váratlan (pl. adatbázis-) hiba: egységes 503, a részletek nélkül naplózva. */
export function guarded<A extends unknown[]>(name: string, handler: (...args: A) => Promise<NextResponse>) {
  return async (...args: A): Promise<NextResponse> => {
    try {
      return await handler(...args)
    } catch (error) {
      console.error(`okmany/${name} hiba:`, error instanceof Error ? error.name : "ismeretlen")
      return scanError("SZOLGALTATAS", 503)
    }
  }
}
