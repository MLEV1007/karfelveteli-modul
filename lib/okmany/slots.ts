// Okmányfotós kitöltés: milyen fotókat kérünk, és melyikből mely űrlapmezők olvashatók ki.
// Tiszta modul (kliens és szerver közösen használja) — titkot és szerver-függőséget nem tartalmazhat.
import type { OwnerTypeValue } from "../ownerType"

export const SCAN_SLOTS = [
  "forgalmi_1",
  "forgalmi_2",
  "tulaj_szemelyi",
  "tulaj_lakcim",
  "vezeto_jogositvany",
  "vezeto_lakcim",
] as const
export type ScanSlot = (typeof SCAN_SLOTS)[number]

export const DOC_KINDS = ["forgalmi", "szemelyi", "lakcim", "jogositvany"] as const
export type DocKind = (typeof DOC_KINDS)[number]

/** Kizárólag ezeket az űrlapmezőket tölthetjük ki okmányból. */
export const SCAN_FIELDS = [
  "ownerName",
  "ownerAddress",
  "idOrTaxNumber",
  "driverName",
  "driverAddress",
  "driverBirthDate",
  "driverLicenseNumber",
  "driverLicenseValidUntil",
  "vehiclePlate",
  "vehicleMake",
  "vehicleModel",
  "vehicleYear",
  "vehicleVin",
  "vehicleRegistrationDate",
  "vehicleInspectionValidUntil",
  "vehicleEngineCapacity",
  "vehiclePowerKw",
  "vehicleColor",
] as const
export type ScanField = (typeof SCAN_FIELDS)[number]

export const FIELD_LABELS: Record<ScanField, string> = {
  ownerName: "Tulajdonos neve",
  ownerAddress: "Tulajdonos címe",
  idOrTaxNumber: "Személyazonosító okmány száma",
  driverName: "Vezető neve",
  driverAddress: "Vezető lakcíme",
  driverBirthDate: "Vezető születési ideje",
  driverLicenseNumber: "Vezetői engedély száma",
  driverLicenseValidUntil: "Vezetői engedély érvényessége",
  vehiclePlate: "Rendszám",
  vehicleMake: "Gyártmány (márka)",
  vehicleModel: "Típus (modell)",
  vehicleYear: "Évjárat",
  vehicleVin: "Alvázszám (VIN)",
  vehicleRegistrationDate: "Forgalomba helyezés dátuma",
  vehicleInspectionValidUntil: "Műszaki érvényesség",
  vehicleEngineCapacity: "Hengerűrtartalom (cm³)",
  vehiclePowerKw: "Teljesítmény (kW)",
  vehicleColor: "Szín",
}

const VEHICLE_FIELDS: ScanField[] = [
  "vehiclePlate",
  "vehicleMake",
  "vehicleModel",
  "vehicleYear",
  "vehicleVin",
  "vehicleRegistrationDate",
  "vehicleInspectionValidUntil",
  "vehicleEngineCapacity",
  "vehiclePowerKw",
  "vehicleColor",
  "ownerName",
  "ownerAddress",
]

export interface SlotInfo {
  kind: DocKind
  label: string
  hint: string
  optional?: boolean
  fields: ScanField[]
}

export const SLOT_INFO: Record<ScanSlot, SlotInfo> = {
  forgalmi_1: {
    kind: "forgalmi",
    label: "Forgalmi engedély",
    hint: "Hajtsa szét, és az adatokat tartalmazó oldalt fotózza le.",
    fields: VEHICLE_FIELDS,
  },
  forgalmi_2: {
    kind: "forgalmi",
    label: "Forgalmi engedély, másik oldal",
    hint: "Csak akkor kell, ha az adatok egy része a másik oldalon van.",
    optional: true,
    fields: VEHICLE_FIELDS,
  },
  tulaj_szemelyi: {
    kind: "szemelyi",
    label: "Tulajdonos személyi igazolványa",
    hint: "Az előlapját fotózza le, ahol a név és az okmányszám látszik.",
    fields: ["ownerName", "idOrTaxNumber"],
  },
  tulaj_lakcim: {
    kind: "lakcim",
    label: "Tulajdonos lakcímkártyája",
    hint: "Azt az oldalát fotózza le, amelyen a lakóhely címe olvasható. A másik oldalra nincs szükség.",
    fields: ["ownerAddress"],
  },
  vezeto_jogositvany: {
    kind: "jogositvany",
    label: "Vezető jogosítványa",
    hint: "Az előlapját fotózza le, ahol a név és az érvényesség látszik.",
    fields: ["driverName", "driverBirthDate", "driverLicenseNumber", "driverLicenseValidUntil"],
  },
  vezeto_lakcim: {
    kind: "lakcim",
    label: "Vezető lakcímkártyája",
    hint: "Azt az oldalát fotózza le, amelyen a lakóhely címe olvasható. A másik oldalra nincs szükség.",
    fields: ["driverAddress"],
  },
}

export interface ScanPlan {
  ownerType: OwnerTypeValue
  driverSameAsOwner: boolean
}

/** A két előzetes válaszból összeállított fotólista. Cégnél nem kérünk személyi okmányt a tulajdonoshoz. */
export function slotsForPlan(plan: ScanPlan): ScanSlot[] {
  const slots: ScanSlot[] = ["forgalmi_1", "forgalmi_2"]
  const isCompany = plan.ownerType === "CEG"
  if (!isCompany) slots.push("tulaj_szemelyi", "tulaj_lakcim")
  slots.push("vezeto_jogositvany")
  if (isCompany || !plan.driverSameAsOwner) slots.push("vezeto_lakcim")
  return slots
}

export type Confidence = "biztos" | "ellenorizendo"
export type FieldWarning = "lejart" | "formatum"

export interface ScannedValue {
  value: string
  confidence: Confidence
  warning?: FieldWarning
}
export type ScannedFields = Partial<Record<ScanField, ScannedValue>>

// A telefonnak és a PC-nek is visszaadható, zárt hibakód-lista
export const SCAN_ERROR_MESSAGES = {
  OLVASHATATLAN: "Nem olvasható jól. Tegye sötét asztalra az okmányt, kerülje a vakut, és töltse ki vele a képet.",
  CSILLOG: "Becsillan a fény. Döntse meg kicsit az okmányt, és fotózza le újra.",
  LEVAGOTT: "Az okmány egy része lemaradt a képről. Fotózza le úgy, hogy mind a négy sarka látsszon.",
  KICSI_KEP: "Túl kicsi a kép. Fotózza le közelebbről.",
  ROSSZ_OKMANY: "Ez nem a kért okmánynak tűnik.",
  NINCS_LAKCIM: "Ezen az oldalon nem találtunk lakcímet. Fordítsa meg a kártyát, és azt az oldalt fotózza le, amelyen a lakóhely címe olvasható.",
  ROSSZ_KEP: "Ezt a képet nem tudjuk megnyitni. Készítsen új fotót.",
  TUL_NAGY: "Túl nagy a kép. Készítsen új fotót.",
  TUL_SOK_KEP: "Elérte a fotók számának határát. A hiányzó adatokat kézzel töltheti ki.",
  LEJART: "A link lejárt, vagy a számítógépen már befejezték a kitöltést. Ha még fotózna, kérjen ott új QR-kódot.",
  FOGLALT: "Ezt a linket már használja egy telefon. A számítógépen kérhet új QR-kódot.",
  SZOLGALTATAS: "Most nem sikerült a kiolvasás. Próbálja újra, vagy töltse ki kézzel.",
  SZUNETEL: "A fotós kitöltés most nem elérhető. Kérjük, töltse ki kézzel az adatokat.",
  TUL_SOK_KERES: "Túl sok kérés érkezett. Várjon egy kicsit, vagy töltse ki kézzel az adatokat.",
  ERVENYTELEN: "Érvénytelen kérés.",
} as const
export type ScanErrorCode = keyof typeof SCAN_ERROR_MESSAGES
