import { z } from "zod"
import { equipmentChecklistSchema } from "./equipment"
import {
  VEHICLE_CATEGORY_VALUES,
  WORK_PROCESS_VALUES,
  VEHICLE_CONDITION_VALUES,
} from "./protocolChoices"
import { DAMAGE_TYPE_VALUES, WINDSHIELD_CAUSE_VALUES, windshieldCauseIssues } from "./damageTypes"
import { OWNER_TYPE_VALUES, TAX_NUMBER_REGEX } from "./ownerType"
import { AUTHORIZATION_KEYS } from "./workshop"

// A technikus által kiválasztott meghatalmazások — legalább egy kötelező, ismétlődés nélkül
const selectedAuthorizationsSchema = z
  .array(z.enum(AUTHORIZATION_KEYS))
  .min(1, "Legalább egy meghatalmazást ki kell választani")
  .transform((keys) => AUTHORIZATION_KEYS.filter((k) => keys.includes(k)))

// ─────────────────────────────────────────────────────────────
// Enum-szerű literál listák — Prisma enumokkal szinkronban tartva
// ─────────────────────────────────────────────────────────────
export const INSURANCE_COMPANIES = [
  "ALLIANZ",
  "CIG",
  "GENERALI",
  "GROUPAMA",
  "UNIQA",
  "KH_BIZTOSITO",
  "UNION",
  "SIGNAL_IDUNA",
  "WABERERS",
  "GENERTEL",
  "GRANIT",
  "MAGYAR_POSTA_BIZTOSITO",
  "EGYEB",
] as const

export type InsuranceCompanyValue = (typeof INSURANCE_COMPANIES)[number]

export const INSURANCE_COMPANY_LABELS: Record<InsuranceCompanyValue, string> = {
  ALLIANZ: "Allianz Hungária",
  CIG: "CIG Biztosító",
  GENERALI: "Generali Biztosító",
  GROUPAMA: "Groupama Biztosító",
  UNIQA: "UNIQA Biztosító",
  KH_BIZTOSITO: "K&H Biztosító",
  UNION: "UNION Biztosító",
  SIGNAL_IDUNA: "Signal Iduna Biztosító",
  WABERERS: "Wáberer Hungária Biztosító",
  GENERTEL: "Genertel Biztosító",
  GRANIT: "Gránit Biztosító",
  MAGYAR_POSTA_BIZTOSITO: "Magyar Posta Biztosító",
  EGYEB: "Egyéb biztosító",
}

// Legördülők: megjelenítési felirat szerint ABC (magyar rendezés), az "Egyéb biztosító" MINDIG
// utolsó. Közös forrás a Step2 és az EditForm számára — nem az enum sorrendjén múlik.
export function sortedInsuranceOptions(): { value: InsuranceCompanyValue; label: string }[] {
  const known = INSURANCE_COMPANIES.filter((v) => v !== "EGYEB")
    .map((value) => ({ value, label: INSURANCE_COMPANY_LABELS[value] }))
    .sort((a, b) => a.label.localeCompare(b.label, "hu"))
  return [...known, { value: "EGYEB" as InsuranceCompanyValue, label: INSURANCE_COMPANY_LABELS.EGYEB }]
}

// A szabad szöveges biztosító-mezők (CASCO / kötelező / illetékes) névlistája: ugyanaz a
// rendezés, "Egyéb biztosító" nélkül (azt a SelectWithOther adja hozzá "Egyéb..." opcióként).
export function sortedInsurerNameOptions(): { value: string; label: string }[] {
  return sortedInsuranceOptions()
    .filter((o) => o.value !== "EGYEB")
    .map(({ label }) => ({ value: label, label }))
}

const insuranceCompanySchema = z.enum(INSURANCE_COMPANIES, {
  errorMap: () => ({ message: "Válasszon biztosítót" }),
})

// Az "Egyéb biztosító" választásnál a tényleges nevet az insuranceCompanyOther
// szabadszöveges mező tartalmazza — ez adja a megjelenítendő biztosító-nevet mindenhol
// (PDF, email, admin felületek), hogy az "Egyéb biztosító" placeholder helyett a valós név jelenjen meg.
export function getInsuranceCompanyLabel(
  insuranceCompany?: InsuranceCompanyValue | null,
  insuranceCompanyOther?: string | null
): string {
  if (!insuranceCompany) return "—"
  if (insuranceCompany === "EGYEB") {
    return insuranceCompanyOther?.trim() || INSURANCE_COMPANY_LABELS.EGYEB
  }
  return INSURANCE_COMPANY_LABELS[insuranceCompany]
}

// ─────────────────────────────────────────────────────────────
// Mező-szintű validátorok újrahasználva
// ─────────────────────────────────────────────────────────────
const VIN_REGEX = /^[A-HJ-NPR-Z0-9]{17}$/ // I, O, Q kizárva (ISO 3779)
const vinSchema = z.preprocess(
  (val) => (typeof val === "string" ? val.toUpperCase() : val),
  z
    .string()
    .length(17, "A VIN szám pontosan 17 karakter hosszú")
    .regex(VIN_REGEX, "A VIN szám nem tartalmazhat I, O vagy Q betűt")
)

const PHONE_REGEX = /^\+?[0-9\s-]{7,20}$/
// Naptárhelyes dátum/idő ellenőrzés (szerver és kliens közös szabálya): a "2026-02-31",
// "9999-99-99" vagy a DateField "invalid" jelzője nem megy át.
const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/
const DATE_TIME_REGEX = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?Z?$/

function isCalendarDate(y: number, m: number, d: number): boolean {
  if (y < 1900 || y > 2099 || m < 1 || m > 12 || d < 1) return false
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export function isValidDateOnly(val: string): boolean {
  const m = DATE_ONLY_REGEX.exec(val)
  return !!m && isCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]))
}

export function isValidDateTimeLocal(val: string): boolean {
  const m = DATE_TIME_REGEX.exec(val)
  return (
    !!m &&
    isCalendarDate(Number(m[1]), Number(m[2]), Number(m[3])) &&
    Number(m[4]) <= 23 &&
    Number(m[5]) <= 59
  )
}

// Aláírás: kizárólag PNG data URL, korlátozott méretben (a kliens exportja ~20–100 KB;
// a felső korlát egyezik a SignaturePad MAX_DATA_URL_LENGTH értékével).
export const signatureDataUrlSchema = z
  .string()
  .max(1_500_000, "Az aláírás túl nagy")
  // PNG fejléc (iVBORw0KGgo = 89 50 4E 47 0D 0A 1A 0A) + érvényes base64 karakterkészlet
  .regex(/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/, "Érvénytelen aláírás formátum")
  .refine((v) => (v.length - "data:image/png;base64,".length) % 4 === 0, "Érvénytelen aláírás kódolás")

// YYYY-MM-DD dátum-only mező (forgalomba helyezés / műszaki érvényesség, születési idő,
// jogosítvány érvényesség). Üres érték megengedett (opcionális mező).
export const dateOnlySchema = z
  .string()
  .optional()
  .refine((val) => !val || isValidDateOnly(val), "Hiányos vagy érvénytelen dátum")

// Évjárat: a felső határ a következő naptári év (az új modellévű autók már az előző évben
// megjelennek). A határ minden ellenőrzéskor frissen számolódik, nem a modul betöltésekor,
// így évváltáskor sem újraindítás, sem kódmódosítás nem kell.
export const vehicleYearSchema = z.coerce
  .number()
  .min(1970)
  .refine((year) => year <= new Date().getFullYear() + 1, "Az évjárat legfeljebb a következő év lehet")
  .optional()

const vehicleCategorySchema = z.enum(VEHICLE_CATEGORY_VALUES, {
  errorMap: () => ({ message: "Válassza ki a jármű kategóriáját" }),
})
const workProcessSchema = z.enum(WORK_PROCESS_VALUES, {
  errorMap: () => ({ message: "Válassza ki a munkafolyamatot" }),
})
const vehicleConditionSchema = z.enum(VEHICLE_CONDITION_VALUES, {
  errorMap: () => ({ message: "Válassza ki a jármű állapotát" }),
})
// Üres select/radio érték ("") -> undefined, hogy az opcionális enum mezők ne bukjanak el rajta
function emptyToUndefined(val: unknown) {
  return val === "" || val === null ? undefined : val
}

const phoneSchema = z
  .string()
  .regex(PHONE_REGEX, "Érvénytelen telefonszám formátum (pl. +36 30 123 4567)")

// A "YYYY-MM-DDTHH:mm" datetime-local érték év részét korlátozzuk 4 számjegyre —
// egyes böngészők (pl. Chrome) a natív dátumválasztóban gépeléskor ennél többet is
// elfogadnak, ezért ezt a szerver oldalon is ki kell kényszeríteni.
export const accidentDateSchema = z
  .string()
  .optional()
  .refine(
    (val) => !val || isValidDateTimeLocal(val),
    "Hiányos vagy érvénytelen időpont (4 jegyű év, 1900–2099 között)"
  )

// Ha az "EGYEB" (egyéb biztosító) opciót választja a felhasználó, a konkrét nevet
// szabadszöveges mezőben kell megadnia — ezt a damageReportObjectSchema-ra épülő
// sémák mindegyikén (damageReportSchema, editReportSchema, fullReportSchema) kikényszerítjük.
function insuranceOtherRequired(data: { insuranceCompany?: string; insuranceCompanyOther?: string }) {
  return data.insuranceCompany !== "EGYEB" || !!data.insuranceCompanyOther?.trim()
}

const insuranceOtherRefinement = {
  message: "Adja meg az egyéb biztosító nevét",
  path: ["insuranceCompanyOther"],
}

const damageReportObjectSchema = z.object({
  // 1. lépés — Személyes adatok
  // Magánszemély / cég — opcionális, hogy a régi (mező nélküli) rekordok is érvényesek
  // maradjanak; az új beküldéseknél a damageReportSchema kötelezővé teszi.
  ownerType: z.preprocess(emptyToUndefined, z.enum(OWNER_TYPE_VALUES).optional()),
  ownerName: z.string().min(2, "Legalább 2 karakter szükséges"),
  ownerAddress: z.string().min(2, "A lakcím megadása kötelező"),
  idOrTaxNumber: z.string().min(5, "Adja meg a személyazonosító okmány számát / az adószámot"),
  // "A vezető személye és a tulajdonos személye megegyezik" — opcionális, hogy a régi
  // (mező nélküli) rekordok szerkesztése is érvényes maradjon.
  driverSameAsOwner: z.boolean().optional(),
  driverName: z.string().optional(),
  driverAddress: z.string().optional(),
  driverPhone: z.string().optional(),
  driverBirthDate: dateOnlySchema,
  driverLicenseNumber: z.string().optional(),
  driverLicenseValidUntil: dateOnlySchema,
  customerEmail: z.string().email("Érvénytelen e-mail cím"),
  customerPhone: phoneSchema,

  // 2. lépés — Jármű, biztosítás és felelősség (ki okozta a kárt?)
  vehiclePlate: z.string().min(3, "Rendszám minimum 3 karakter"),
  vehicleMake: z.string().min(1, "Gyártmány kötelező"),
  vehicleModel: z.string().min(1, "Típus kötelező"),
  vehicleYear: vehicleYearSchema,
  vehicleVin: vinSchema,
  liableParty: z.enum(["own", "other", "both"], {
    errorMap: () => ({ message: "Válasszon felelős felet" }),
  }),
  hasCasco: z.boolean(),
  cascoInsurer: z.string().optional(),
  liabilityInsurer: z.string().optional(),
  relevantInsurer: z.string().optional(),
  insuranceCompany: insuranceCompanySchema,
  insuranceCompanyOther: z.string().optional(),
  vehicleRegistrationDate: dateOnlySchema,
  vehicleInspectionValidUntil: dateOnlySchema,
  vehicleEngineCapacity: z.coerce.number().int().min(0).optional(),
  vehiclePowerKw: z.coerce.number().int().min(0).optional(),
  vehicleColor: z.string().optional(),

  // 3. lépés — Baleset körülményei
  accidentDate: accidentDateSchema,
  accidentCountry: z.string().optional(),
  accidentCity: z.string().optional(),
  accidentStreet: z.string().optional(),
  outsideSettlement: z.boolean(),
  roadNumber: z.string().optional(),
  kilometerMark: z.string().optional(),
  policeInvolved: z.boolean(),
  policeStation: z.string().optional(),
  otherVehiclePlate: z.string().optional(),
  otherVehicleType: z.string().optional(),
  otherVehicleColor: z.string().optional(),
  additionalParties: z.string().optional(),
  vehicleInspectionLocation: z.string().optional(),

  // 4. lépés — Kár és sérülés
  damageType: z.preprocess(emptyToUndefined, z.enum(DAMAGE_TYPE_VALUES).optional()),
  // Szélvédős típusnál kötelező (lásd windshieldCauseRefinement); régi rekordoknál null/hiányzik
  windshieldCause: z.preprocess(emptyToUndefined, z.enum(WINDSHIELD_CAUSE_VALUES).optional()),
  windshieldCauseOther: z.string().trim().max(500, "Legfeljebb 500 karakter lehet").optional(),
  damageDescription: z.string().min(20, "A kár leírása legalább 20 karakter kell legyen"),
  damagePoints: z
    .array(
      z.object({
        x: z.number(),
        y: z.number(),
        dx: z.number(),
        dy: z.number(),
        label: z.string(),
      })
    )
    .optional(),
  photoUrls: z.array(z.string()).optional(),

  // 5. lépés — Nyilatkozatok
  underInfluence: z.boolean(),
  licenseValid: z.boolean(),
  vatReclaimEligible: z.boolean(),
  taxNumber: z.string().optional(),
  consentToPhotocopy: z.boolean(),
  cascoClaimRequest: z.boolean(),
  vehicleEncumbrance: z.boolean(),
  encumbranceFinancier: z.string().optional(),

  // 6. lépés — Meghatalmazás (jogi nyilatkozatok)
  accept8DayPayment: z.literal(true, {
    errorMap: () => ({ message: "A 8 napos fizetési záradék elfogadása kötelező" }),
  }),
  knowsCascoTerms: z.literal(true, {
    errorMap: () => ({ message: "A CASCO feltételek tudomásul vétele kötelező" }),
  }),

  // 7. lépés — Aláírás
  ownerSignatureUrl: z.string().min(1, "Tulajdonos aláírása kötelező").pipe(signatureDataUrlSchema),
  driverSignatureUrl: z.union([z.literal(""), signatureDataUrlSchema]).optional(),
  gdprConsent: z.literal(true, {
    errorMap: () => ({ message: "GDPR beleegyezés kötelező" }),
  }),

  // Idempotencia-kulcs: a kliens egyszer generálja (UUID), és minden újrapróbálásnál
  // ugyanazt küldi — a szerver ugyanarra a kulcsra ugyanazt a rekordot adja vissza.
  // Opcionális, hogy a régi kliens (kulcs nélkül) is működjön.
  clientRequestId: z.string().uuid("Érvénytelen kérés-azonosító").optional(),
})

// Eltérő vezető és tulajdonos esetén a vezető aláírása is kötelező (azonos személynél
// egyszer írnak alá, és ugyanaz az aláírás kerül mindkét dobozba).
function driverSignatureRequired(data: { driverSameAsOwner?: boolean; driverSignatureUrl?: string }) {
  return data.driverSameAsOwner !== false || !!data.driverSignatureUrl
}

const driverSignatureRefinement = {
  message: "A vezető aláírása kötelező, ha a vezető nem azonos a tulajdonossal",
  path: ["driverSignatureUrl"],
}

// Cég esetén az azonosító mező adószám, 12345678-1-12 formátumban
function ownerTaxNumberFormat(data: { ownerType?: string; idOrTaxNumber?: string }) {
  return data.ownerType !== "CEG" || TAX_NUMBER_REGEX.test((data.idOrTaxNumber ?? "").trim())
}

const ownerTaxNumberRefinement = {
  message: "Érvénytelen adószám (formátum: 12345678-1-12)",
  path: ["idOrTaxNumber"],
}

// Szélvédős típusnál kötelező ok; EGYEB oknál kötelező, nem üres szabad szöveg
function addWindshieldCauseIssues(
  data: { damageType?: string; windshieldCause?: string; windshieldCauseOther?: string },
  ctx: z.RefinementCtx
) {
  for (const issue of windshieldCauseIssues(data)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: issue.message, path: [issue.path] })
  }
}

export const damageReportSchema = damageReportObjectSchema
  .superRefine(addWindshieldCauseIssues)
  .refine(insuranceOtherRequired, insuranceOtherRefinement)
  .refine(driverSignatureRequired, driverSignatureRefinement)
  .refine(ownerTaxNumberFormat, ownerTaxNumberRefinement)
  // Új beküldésnél kötelező: magánszemély/cég választás és a káresemény időpontja
  // (utóbbi a meghatalmazáson is szerepel)
  .refine((d) => !!d.ownerType, {
    message: "Válassza ki, hogy magánszemély vagy cég a tulajdonos",
    path: ["ownerType"],
  })
  .refine((d) => !!d.accidentDate, {
    message: "A káresemény időpontjának megadása kötelező",
    path: ["accidentDate"],
  })

export type DamageReportInput = z.infer<typeof damageReportObjectSchema>

// Szerkesztési schema — csak a módosítható mezőket tartalmazza
// Readonly: photoUrls, aláírások, gdprConsent, meghatalmazás jognyilatkozatok, createdAt, emailSentAt
// A VIN / biztosító / lakcím / igazolványszám / telefon mezőket lazítjuk, hogy a régebbi,
// e mezők nélkül beküldött jelentések is továbbra is szerkeszthetők maradjanak.
const editReportObjectSchema = damageReportObjectSchema
  .omit({
    photoUrls: true,
    ownerSignatureUrl: true,
    driverSignatureUrl: true,
    gdprConsent: true,
    accept8DayPayment: true,
    knowsCascoTerms: true,
    clientRequestId: true,
  })
  .extend({
    ownerAddress: z.string().optional(),
    idOrTaxNumber: z.string().optional(),
    customerPhone: z.string().optional(),
    vehicleVin: vinSchema.optional(),
    insuranceCompany: insuranceCompanySchema.optional(),
    // Jegyzőkönyv kizárólagos választásai — a technikus utólag is javíthatja őket
    // (a 2026-09 előtti lezárásoknál a PATCH végpont nem mentette el ezeket).
    vehicleCategory: z.preprocess(emptyToUndefined, vehicleCategorySchema.optional()),
    workProcess: z.preprocess(emptyToUndefined, workProcessSchema.optional()),
    vehicleCondition: z.preprocess(emptyToUndefined, vehicleConditionSchema.optional()),
    // A kiválasztott meghatalmazások utólag is módosíthatók (mentéskor a PDF-ek újragenerálódnak)
    selectedAuthorizations: selectedAuthorizationsSchema.optional(),
  })
  .strict()

export const editReportSchema = editReportObjectSchema
  .superRefine(addWindshieldCauseIssues)
  .refine(insuranceOtherRequired, insuranceOtherRefinement)
  .refine(ownerTaxNumberFormat, ownerTaxNumberRefinement)

// A korábban (szélvédő-ok nélkül) beküldött szélvédős rekordok szerkesztéséhez: az ok ilyenkor
// nem kötelező (null marad). Az admin szerkesztés csak akkor használja, ha a mentett rekord ilyen,
// és a kérés sem tartalmaz okot.
export const editReportLegacyWindshieldSchema = editReportObjectSchema
  .refine(insuranceOtherRequired, insuranceOtherRefinement)
  .refine(ownerTaxNumberFormat, ownerTaxNumberRefinement)

export type EditReportInput = z.infer<typeof editReportSchema>

// ─────────────────────────────────────────────────────────────
// Jegyzőkönyv — technikusi adatok (csak a /admin/munkalap felületen)
// ─────────────────────────────────────────────────────────────
const munkalapObjectSchema = z.object({
  vehicleCheckIn: z
    .string()
    .min(1, "Az átvétel időpontja kötelező")
    .refine(isValidDateTimeLocal, "Hiányos vagy érvénytelen átvételi időpont"),
  vehicleCheckOut: z
    .string()
    .min(1, "A visszaadás időpontja kötelező")
    .refine(isValidDateTimeLocal, "Hiányos vagy érvénytelen visszaadási időpont"),
  vehicleCategory: vehicleCategorySchema,
  workProcess: workProcessSchema,
  vehicleCondition: vehicleConditionSchema,
  selectedAuthorizations: selectedAuthorizationsSchema,
  equipmentChecklist: equipmentChecklistSchema,
  damageNotes: z.string().min(1, "Az átvételkori állapot rögzítése kötelező"),
  technicianName: z.string().min(2, "A technikus neve kötelező"),
  technicianSignatureUrl: z
    .string()
    .min(1, "A technikus (átvevő) aláírása kötelező")
    .pipe(signatureDataUrlSchema),
})

function checkOutAfterCheckIn(data: { vehicleCheckIn: string; vehicleCheckOut: string }) {
  return new Date(data.vehicleCheckOut) > new Date(data.vehicleCheckIn)
}

const checkOutRefinement = {
  message: "A visszaadás időpontja az átvétel időpontja után kell legyen",
  path: ["vehicleCheckOut"],
}

export const munkalapSchema = munkalapObjectSchema.refine(checkOutAfterCheckIn, checkOutRefinement)
export type MunkalapInput = z.infer<typeof munkalapSchema>

// A technikus lezáráskor a teljes, összevont rekordnak érvényesnek kell lennie
export const fullReportSchema = damageReportObjectSchema
  .merge(munkalapObjectSchema)
  .refine(checkOutAfterCheckIn, checkOutRefinement)
  .refine(insuranceOtherRequired, insuranceOtherRefinement)
export type FullReportInput = z.infer<typeof fullReportSchema>
