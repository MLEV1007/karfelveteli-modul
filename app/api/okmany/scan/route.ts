import type { NextRequest } from "next/server"
import { BodyTooLargeError, readBodyLimited } from "@/lib/bodyLimit"
import { alertOperator } from "@/lib/okmany/alert"
import { MAX_IMAGES_PER_SESSION, MAX_IMAGE_BYTES, dailyImageLimit } from "@/lib/okmany/config"
import { evaluateAnswer } from "@/lib/okmany/evaluate"
import { GeminiScanError, readDocument } from "@/lib/okmany/gemini"
import { PAUSE_FLAG, activeStore, badOrigin, dayKey, guarded, scanError, scanJson } from "@/lib/okmany/http"
import { ScanImageError, prepareImage } from "@/lib/okmany/image"
import { saveResult, sessionFromRequest } from "@/lib/okmany/session"
import { SCAN_SLOTS, SLOT_INFO, type ScanSlot } from "@/lib/okmany/slots"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"
export const maxDuration = 30

const DAY_SECONDS = 24 * 60 * 60
const PAUSE_SECONDS = 10 * 60

/** Egy fotó kiolvasása. A törzs maga a kép; a kép csak a kérés idejére, memóriában létezik. */
export const POST = guarded("scan", async (req: NextRequest) => {
  const store = activeStore()
  if (!store) return scanError("SZUNETEL", 503)
  const denied = badOrigin(req)
  if (denied) return denied

  const role = req.nextUrl.searchParams.get("szerep") === "telefon" ? "telefon" : "pc"
  const session = await sessionFromRequest(store, req, role)
  if (!session) return scanError("LEJART", 410)
  const slot = req.nextUrl.searchParams.get("foto") as ScanSlot | null
  if (!slot || !SCAN_SLOTS.includes(slot) || !session.slots.includes(slot)) return scanError("ERVENYTELEN", 400)
  if (await store.hasFlag(PAUSE_FLAG)) return scanError("SZUNETEL", 503)

  let jpeg: Buffer
  try {
    jpeg = await prepareImage(await readBodyLimited(req, MAX_IMAGE_BYTES))
  } catch (error) {
    if (error instanceof BodyTooLargeError) return scanError("TUL_NAGY", 413)
    if (error instanceof ScanImageError) return scanError(error.code, 422)
    throw error
  }

  // A keretek a fizetős hívás ELŐTT, atomi számlálóval foglalódnak
  const used = await store.increment(session.id, "kepek")
  if (used === null) return scanError("LEJART", 410)
  if (used > MAX_IMAGES_PER_SESSION) return scanError("TUL_SOK_KEP", 429)
  if ((await store.count(dayKey(), DAY_SECONDS)) > dailyImageLimit()) {
    await store.setFlag(`${dayKey()}:betelt`, DAY_SECONDS)
    await alertOperator(store, "napi_keret", String(dailyImageLimit()))
    return scanError("SZUNETEL", 503)
  }

  const started = Date.now()
  const log = (outcome: string, extra: Record<string, unknown> = {}) =>
    console.info(JSON.stringify({ type: "okmany_scan", kind: SLOT_INFO[slot].kind, outcome, ms: Date.now() - started, ...extra }))

  let read: Awaited<ReturnType<typeof readDocument>>
  try {
    read = await readDocument(slot, jpeg)
  } catch (error) {
    if (!(error instanceof GeminiScanError)) throw error
    log("gemini_hiba", { code: error.code })
    if (error.failure === "keret") {
      await store.setFlag(PAUSE_FLAG, PAUSE_SECONDS)
      await alertOperator(store, "szolgaltatas", error.code)
      return scanError("SZUNETEL", 503)
    }
    return scanError("SZOLGALTATAS", 502)
  }

  const result = evaluateAnswer(slot, read.answer, session.plan.ownerType)
  log(result.ok ? "ok" : result.code, { tipus: read.answer.tipus, minoseg: read.answer.minoseg, ...read.usage, failures: read.failures })
  if (!result.ok) {
    // Felajánljuk, hogy a képet annak olvassuk be, aminek látszik (ha az is szerepel a listán)
    const alternative = result.detected
      ? session.slots.find((s) => SLOT_INFO[s].kind === result.detected && !session.results[s])
      : undefined
    return scanError(result.code, 422, alternative ? { alternative } : {})
  }
  if (!(await saveResult(store, session.id, slot, result.fields))) return scanError("LEJART", 410)
  return scanJson({ ok: true, found: Object.keys(result.fields).length })
})
