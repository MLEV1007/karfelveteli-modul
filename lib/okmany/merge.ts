// A külön fotókból kiolvasott adatok összefésülése és átvétele az űrlapba (tiszta függvények).
import {
  FIELD_LABELS,
  SCAN_FIELDS,
  SLOT_INFO,
  type Confidence,
  type FieldWarning,
  type ScanField,
  type ScanPlan,
  type ScanSlot,
  type ScannedFields,
} from "./slots"

export type SlotResults = Partial<Record<ScanSlot, ScannedFields>>

export interface Proposal {
  field: ScanField
  label: string
  value: string
  confidence: Confidence
  warning?: FieldWarning
  sources: string[]
  /** Másik okmányon talált, eltérő érték */
  alternatives: { value: string; source: string }[]
}

// Mezőnként melyik okmány a mérvadó, ha több helyről is van adat
const PRIORITY: Partial<Record<ScanField, ScanSlot[]>> = {
  ownerName: ["tulaj_szemelyi", "forgalmi_1", "forgalmi_2"],
  ownerAddress: ["tulaj_lakcim", "forgalmi_1", "forgalmi_2"],
}
const DEFAULT_ORDER: ScanSlot[] = [
  "forgalmi_1",
  "forgalmi_2",
  "tulaj_szemelyi",
  "tulaj_lakcim",
  "vezeto_jogositvany",
  "vezeto_lakcim",
]

const NOT_ALNUM = new RegExp("[^\\p{L}\\p{N}]", "gu")

/** Írásmódtól független összevetés (kis/nagybetű, szóköz, írásjel). */
export function sameValue(a: string, b: string): boolean {
  const key = (s: string) => s.toLocaleLowerCase("hu").replace(NOT_ALNUM, "")
  return key(a) === key(b)
}

export function buildProposals(results: SlotResults, plan: ScanPlan): Proposal[] {
  const isCompany = plan.ownerType === "CEG"
  const same = !isCompany && plan.driverSameAsOwner
  const proposals: Proposal[] = []

  for (const field of SCAN_FIELDS) {
    // Ha a tulajdonos vezetett, a vezető neve és címe a tulajdonoséból másolódik (külön nem kérdezzük)
    if (same && (field === "driverName" || field === "driverAddress")) continue
    // Cégnél az adószám nincs rajta az okmányokon
    if (isCompany && field === "idOrTaxNumber") continue

    const candidates = (PRIORITY[field] ?? DEFAULT_ORDER).flatMap((slot) => {
      const v = results[slot]?.[field]
      return v ? [{ ...v, source: SLOT_INFO[slot].label }] : []
    })
    // Tulajdonos = vezető: a jogosítványon szereplő név is a tulajdonosé
    if (same && field === "ownerName") {
      const v = results.vezeto_jogositvany?.driverName
      if (v) candidates.push({ ...v, source: SLOT_INFO.vezeto_jogositvany.label })
    }
    if (candidates.length === 0) continue

    const best = candidates[0]
    const alternatives: Proposal["alternatives"] = []
    for (const c of candidates.slice(1)) {
      if (!sameValue(c.value, best.value) && !alternatives.some((a) => sameValue(a.value, c.value))) {
        alternatives.push({ value: c.value, source: c.source })
      }
    }
    // Magánszemélynél a forgalmiból jövő név/cím csak javaslat (az üzembentartó lehet más)
    const ownerFromRegistration =
      (field === "ownerName" || field === "ownerAddress") && best.source.startsWith("Forgalmi")
    proposals.push({
      field,
      label: isCompany && field === "ownerName" ? "Cégnév" : isCompany && field === "ownerAddress" ? "Székhely" : FIELD_LABELS[field],
      value: best.value,
      confidence:
        alternatives.length > 0 || ownerFromRegistration ? "ellenorizendo" : best.confidence,
      ...(best.warning ? { warning: best.warning } : {}),
      sources: Array.from(new Set(candidates.filter((c) => sameValue(c.value, best.value)).map((c) => c.source))),
      alternatives,
    })
  }
  return proposals
}

export type FormValues = Record<string, unknown>
const NUMERIC_FIELDS = new Set<ScanField>(["vehicleYear", "vehicleEngineCapacity", "vehiclePowerKw"])

export const asText = (v: unknown): string => (v === undefined || v === null ? "" : String(v)).trim()

/**
 * A jóváhagyott értékekből űrlap-módosítás. Üres értéket nem írunk be (meglévő adatot nem töröl),
 * és a tulajdonos–vezető szinkron ugyanúgy működik, mint a kézi kitöltésnél.
 */
export function buildFormPatch(approved: Partial<Record<ScanField, string>>, plan: ScanPlan, current: FormValues): FormValues {
  const isCompany = plan.ownerType === "CEG"
  const same = !isCompany && plan.driverSameAsOwner
  const patch: FormValues = { ownerType: plan.ownerType, driverSameAsOwner: same }

  if (current.driverSameAsOwner === true && !same) {
    // Eddig a tulajdonostól másolt vezetői adatok: ürítjük, ahogy a jelölő kikapcsolásakor is
    patch.driverName = ""
    patch.driverAddress = ""
    patch.driverPhone = ""
  }
  // Típusváltásnál az okmányszám / adószám helyén nem maradhat a másik fajta azonosító
  if (current.ownerType && current.ownerType !== plan.ownerType) patch.idOrTaxNumber = ""

  for (const field of SCAN_FIELDS) {
    const value = approved[field]?.trim()
    if (!value) continue
    if (NUMERIC_FIELDS.has(field)) {
      const n = Number(value)
      if (Number.isFinite(n)) patch[field] = n
    } else {
      patch[field] = field === "vehiclePlate" || field === "vehicleVin" ? value.toUpperCase() : value
    }
  }
  if (same) {
    patch.driverName = patch.ownerName ?? current.ownerName ?? ""
    patch.driverAddress = patch.ownerAddress ?? current.ownerAddress ?? ""
    patch.driverPhone = current.customerPhone ?? ""
  }
  return patch
}

/** Visszavonás: csak azt a mezőt állítja vissza, amelyet a kitöltő azóta nem írt át. */
export function buildUndoPatch(before: FormValues, applied: FormValues, current: FormValues): FormValues {
  const undo: FormValues = {}
  for (const key of Object.keys(applied)) {
    if (Object.is(current[key], applied[key])) undo[key] = before[key]
  }
  return undo
}
