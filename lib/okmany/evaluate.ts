// A képolvasó válaszának értékelése: elfogadható-e, vagy mit kérjünk a fotózótól (tiszta függvény).
import type { OwnerTypeValue } from "../ownerType"
import type { ScanAnswer } from "./gemini"
import { normalizeFields } from "./normalize"
import { SLOT_INFO, type DocKind, type ScanErrorCode, type ScanSlot, type ScannedFields } from "./slots"

const KIND_OF: Record<ScanAnswer["tipus"], DocKind | null> = {
  forgalmi: "forgalmi",
  szemelyi: "szemelyi",
  lakcimkartya: "lakcim",
  jogositvany: "jogositvany",
  mas: null,
}

export type Evaluation =
  | { ok: true; fields: ScannedFields }
  | { ok: false; code: ScanErrorCode; detected?: DocKind }

export function evaluateAnswer(slot: ScanSlot, answer: ScanAnswer, ownerType: OwnerTypeValue, now?: Date): Evaluation {
  const { kind } = SLOT_INFO[slot]
  const detected = KIND_OF[answer.tipus]
  if (detected !== kind) {
    // A lakcímkártya hivatalosan "hatósági igazolvány", ezért más típusnak is tűnhet: a kiolvasott cím dönt
    if (kind === "lakcim" && (detected === "szemelyi" || detected === null)) {
      const fields = normalizeFields(slot, answer.mezok, ownerType, false, now)
      if (Object.keys(fields).length > 0) return { ok: true, fields }
    }
    return { ok: false, code: "ROSSZ_OKMANY", ...(detected ? { detected } : {}) }
  }
  const good = answer.minoseg === "jo"
  const fields = normalizeFields(slot, answer.mezok, ownerType, good, now)
  const found = Object.keys(fields).length
  const enough = good ? found > 0 : found * 2 >= SLOT_INFO[slot].fields.length
  if (enough) return { ok: true, fields }
  if (kind === "lakcim" && good) return { ok: false, code: "NINCS_LAKCIM" }
  return {
    ok: false,
    code: answer.minoseg === "csillogo" ? "CSILLOG" : answer.minoseg === "levagott" ? "LEVAGOTT" : "OLVASHATATLAN",
  }
}
