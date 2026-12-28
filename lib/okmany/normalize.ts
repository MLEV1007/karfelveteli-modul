// A képolvasó válaszának szigorú tisztítása és ellenőrzése (tiszta függvények).
// Alapelv: ami nem értelmezhető, az kimarad — soha nem találgatunk és nem "javítunk" értéket.
import { isValidDateOnly } from "../validation"
import type { OwnerTypeValue } from "../ownerType"
import { SLOT_INFO, type ScanField, type ScanSlot, type ScannedFields, type ScannedValue } from "./slots"

export type RawConfidence = "magas" | "kozepes" | "alacsony"
export interface RawField {
  ertek: string | null
  biztossag: RawConfidence
}

const MAX_TEXT = 200
const NOT_PLATE_CHAR = new RegExp("[^\\p{L}0-9 -]", "gu")
const VIN_REGEX = /^[A-HJ-NPR-Z0-9]{17}$/

export function cleanText(raw: string): string {
  return raw
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\ufeff<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TEXT)
}

/** Magyar személyi azonosító (1 + 6 + 4 jegy): soha nem engedjük tovább. */
export function containsPersonalId(value: string): boolean {
  return /(?<!\d)[1-8][\s-]?\d{6}[\s-]?\d{4}(?!\d)/.test(value)
}

/** ÉÉÉÉ-HH-NN alak az okmányokon szokásos írásmódokból; nem létező nap → null. */
export function normalizeDate(raw: string): string | null {
  const s = raw.trim().replace(/\s+/g, "")
  let m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})\.?$/.exec(s)
  let parts: [string, string, string] | null = m ? [m[1], m[2], m[3]] : null
  if (!parts) {
    m = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4})\.?$/.exec(s)
    if (m) parts = [m[3], m[2], m[1]]
  }
  if (!parts) return null
  const iso = `${parts[0]}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`
  return isValidDateOnly(iso) ? iso : null
}

export function normalizePlate(raw: string): { value: string; known: boolean } {
  const upper = raw.toUpperCase().trim()
  const compact = upper.replace(/[^A-Z0-9]/g, "")
  const m = /^([A-Z]{3,4})(\d{3})$/.exec(compact)
  if (m) return { value: `${m[1]}-${m[2]}`, known: true }
  // Külföldi / egyedi rendszám: az eredeti tagolás marad
  return { value: upper.replace(NOT_PLATE_CHAR, "").replace(/\s+/g, " ").trim().slice(0, 15), known: false }
}

function capitalizeWord(word: string): string {
  return word
    .split("-")
    .map((p) => p.charAt(0).toLocaleUpperCase("hu") + p.slice(1).toLocaleLowerCase("hu"))
    .join("-")
}

/** Csupa nagybetűs név → szokásos írásmód. Vegyes írásmódú nevet nem módosítunk. */
export function normalizePersonName(raw: string): string {
  const s = cleanText(raw).replace(/,/g, "").replace(/\s+/g, " ").trim()
  return s
    .split(" ")
    .map((w) => {
      if (/^dr\.?$/i.test(w)) return "dr."
      return w.length > 1 && w === w.toLocaleUpperCase("hu") ? capitalizeWord(w) : w
    })
    .join(" ")
    .replace(/^dr\./, "Dr.")
}

function parseWhole(raw: string, min: number, max: number): string | null {
  const m = /^(\d{1,3}(?:[ .]\d{3})+|\d+)(?:[.,](\d{1,2}))?\s*(?:kw|cm3|cm³|ccm)?$/i.exec(raw.trim())
  if (!m) return null
  const n = Math.round(Number(`${m[1].replace(/[ .]/g, "")}.${m[2] ?? "0"}`))
  return Number.isFinite(n) && n >= min && n <= max ? String(n) : null
}

const isoToday = (now: Date) => now.toISOString().slice(0, 10)

function normalizeField(
  field: ScanField,
  raw: string,
  ownerType: OwnerTypeValue,
  now: Date
): { value: string; warning?: ScannedValue["warning"] } | null {
  const text = cleanText(raw)
  if (!text || /^(null|n\/a|-+|\*+)$/i.test(text) || containsPersonalId(text)) return null
  const today = isoToday(now)

  switch (field) {
    case "vehiclePlate": {
      const p = normalizePlate(text)
      if (p.value.length < 3) return null
      return p.known ? { value: p.value } : { value: p.value, warning: "formatum" }
    }
    case "vehicleVin": {
      const v = text.toUpperCase().replace(/[\s-]/g, "")
      if (!/^[A-Z0-9]+$/.test(v) || v.length < 5) return null
      return VIN_REGEX.test(v) ? { value: v } : { value: v.slice(0, 17), warning: "formatum" }
    }
    case "driverBirthDate":
    case "vehicleRegistrationDate": {
      const d = normalizeDate(text)
      return d && d <= today ? { value: d } : null
    }
    case "driverLicenseValidUntil":
    case "vehicleInspectionValidUntil": {
      const d = normalizeDate(text)
      if (!d) return null
      return d < today ? { value: d, warning: "lejart" } : { value: d }
    }
    case "vehicleYear": {
      const y = /^\d{4}$/.test(text) ? Number(text) : 0
      return y >= 1970 && y <= now.getUTCFullYear() + 1 ? { value: String(y) } : null
    }
    case "vehicleEngineCapacity": {
      const v = parseWhole(text, 40, 20000)
      return v ? { value: v } : null
    }
    case "vehiclePowerKw": {
      const v = parseWhole(text, 1, 1500)
      return v ? { value: v } : null
    }
    case "idOrTaxNumber":
    case "driverLicenseNumber": {
      const v = text.toUpperCase().replace(/[\s-]/g, "")
      if (!/^[A-Z0-9]{5,15}$/.test(v)) return null
      return /^(\d{6}[A-Z]{2}|[A-Z]{2}\d{6})$/.test(v) ? { value: v } : { value: v, warning: "formatum" }
    }
    case "ownerName":
      return text.length < 2 ? null : { value: ownerType === "CEG" ? text : normalizePersonName(text) }
    case "driverName":
      return text.length < 2 ? null : { value: normalizePersonName(text) }
    case "vehicleColor":
      return { value: text.toLocaleLowerCase("hu").replace(/^./, (c) => c.toLocaleUpperCase("hu")).slice(0, 40) }
    default:
      return text.length < 2 && field !== "vehicleModel" ? null : { value: text }
  }
}

/**
 * A nyers mezők közül csak az adott fotóhoz tartozókat tartja meg, normalizálva.
 * `goodQuality` = false esetén minden érték ellenőrizendő jelzést kap.
 */
export function normalizeFields(
  slot: ScanSlot,
  raw: Partial<Record<string, RawField>>,
  ownerType: OwnerTypeValue,
  goodQuality = true,
  now: Date = new Date()
): ScannedFields {
  const out: ScannedFields = {}
  for (const field of SLOT_INFO[slot].fields) {
    const item = raw[field]
    if (!item || typeof item.ertek !== "string") continue
    const n = normalizeField(field, item.ertek, ownerType, now)
    if (!n) continue
    out[field] = {
      value: n.value,
      confidence: goodQuality && item.biztossag === "magas" && n.warning !== "formatum" ? "biztos" : "ellenorizendo",
      ...(n.warning ? { warning: n.warning } : {}),
    }
  }
  return out
}
