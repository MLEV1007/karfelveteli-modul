// Okmányfotós kitöltés — szerver oldali beállítások (környezeti változókból). Alapból KIKAPCSOLT.
export type ScanAudience = "ki" | "munkatars" | "mindenki"

export const SESSION_TTL_SECONDS = 15 * 60
export const MAX_IMAGES_PER_SESSION = 12
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024
export const GEMINI_TIMEOUT_MS = 12_000

/** OKMANY_ENABLED: "mindenki" | "munkatars" | bármi más / üres = kikapcsolva. */
export function scanAudience(): ScanAudience {
  const v = process.env.OKMANY_ENABLED?.trim().toLowerCase()
  return v === "mindenki" || v === "munkatars" ? v : "ki"
}

export function dailyImageLimit(): number {
  const n = Number(process.env.OKMANY_DAILY_LIMIT)
  return Number.isInteger(n) && n > 0 ? n : 200
}

export function geminiModels(): string[] {
  const primary = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite"
  const fallback = process.env.GEMINI_FALLBACK_MODEL?.trim() || "gemini-3.6-flash"
  return primary === fallback ? [primary] : [primary, fallback]
}

let reported = false
/** Minden szükséges titok megvan-e. A hiányzó változóknak csak a NEVE kerül naplóba, egyszer. */
export function isConfigured(): boolean {
  const missing: string[] = []
  if (!process.env.GEMINI_API_KEY) missing.push("GEMINI_API_KEY")
  if (!process.env.SESSION_SECRET) missing.push("SESSION_SECRET")
  if (!/^[0-9a-fA-F]{64}$/.test(process.env.OKMANY_ENC_KEY ?? "")) missing.push("OKMANY_ENC_KEY (64 hexa karakter)")
  if (missing.length > 0 && !reported) {
    reported = true
    console.error(`Okmányfotós kitöltés letiltva, hiányzó beállítás: ${missing.join(", ")}`)
  }
  return missing.length === 0
}
