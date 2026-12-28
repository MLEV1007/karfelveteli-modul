import { test } from "node:test"
import assert from "node:assert/strict"
import { buildFormPatch, buildProposals, buildUndoPatch, sameValue } from "../../lib/okmany/merge"
import { containsPersonalId, normalizeDate, normalizeFields, normalizePersonName, normalizePlate } from "../../lib/okmany/normalize"
import { evaluateAnswer } from "../../lib/okmany/evaluate"
import { buildPrompt, buildResponseSchema } from "../../lib/okmany/gemini"
import { SCAN_SLOTS, SLOT_INFO, slotsForPlan } from "../../lib/okmany/slots"

const NOW = new Date("2026-12-28T10:00:00Z")
const v = (ertek: string | null, biztossag: "magas" | "kozepes" | "alacsony" = "magas") => ({ ertek, biztossag })
const same = { ownerType: "MAGANSZEMELY", driverSameAsOwner: true } as const
const other = { ownerType: "MAGANSZEMELY", driverSameAsOwner: false } as const
const company = { ownerType: "CEG", driverSameAsOwner: false } as const

test("dátum: okmányokon szokásos alakok, nem létező nap nem megy át", () => {
  assert.equal(normalizeDate("2026.05.03."), "2026-05-03")
  assert.equal(normalizeDate("2026. 05. 03."), "2026-05-03")
  assert.equal(normalizeDate("03.05.2026"), "2026-05-03")
  assert.equal(normalizeDate("2026-02-31"), null)
  assert.equal(normalizeDate("26.05.03"), null)
  assert.equal(normalizeDate("2026-05"), null)
})

test("rendszám: régi, új és külföldi", () => {
  assert.deepEqual(normalizePlate("abc 123"), { value: "ABC-123", known: true })
  assert.deepEqual(normalizePlate("AA BB-123"), { value: "AABB-123", known: true })
  assert.deepEqual(normalizePlate("W 12345 X"), { value: "W 12345 X", known: false })
})

test("név: csupa nagybetűből szokásos írásmód, vegyes írásmód marad", () => {
  assert.equal(normalizePersonName("DR. KOVÁCS-NAGY ÁRPÁD"), "Dr. Kovács-Nagy Árpád")
  assert.equal(normalizePersonName("Őry Éva"), "Őry Éva")
})

test("személyi azonosító soha nem megy tovább", () => {
  assert.ok(containsPersonalId("1 800203 1234"))
  assert.ok(containsPersonalId("2-800203-1234"))
  assert.ok(!containsPersonalId("123456AB"))
  const f = normalizeFields("tulaj_szemelyi", { idOrTaxNumber: v("18002031234"), ownerName: v("Minta János") }, "MAGANSZEMELY", true, NOW)
  assert.deepEqual(Object.keys(f), ["ownerName"])
})

test("alvázszám: hibás értéket nem javítunk, csak megjelöljük", () => {
  const f = (s: string) => normalizeFields("forgalmi_1", { vehicleVin: v(s) }, "MAGANSZEMELY", true, NOW).vehicleVin
  assert.deepEqual(f("wvwzzz1kzaw000001"), { value: "WVWZZZ1KZAW000001", confidence: "biztos" })
  assert.deepEqual(f("WVWZZZ1KZAWO00001"), { value: "WVWZZZ1KZAWO00001", confidence: "ellenorizendo", warning: "formatum" })
  assert.equal(f("WVWZZZ1KZAW")?.warning, "formatum")
})

test("számok, évjárat, jövőbeli és lejárt dátum", () => {
  const f = normalizeFields("forgalmi_1", {
    vehicleEngineCapacity: v("1 598 cm3"), vehiclePowerKw: v("85,0"), vehicleYear: v("2027"),
    vehicleRegistrationDate: v("2027-01-02"), vehicleInspectionValidUntil: v("2026-12-27"), vehicleColor: v("SÖTÉTKÉK"),
  }, "MAGANSZEMELY", true, NOW)
  assert.equal(f.vehicleEngineCapacity?.value, "1598")
  assert.equal(f.vehiclePowerKw?.value, "85")
  assert.equal(f.vehicleYear?.value, "2027")
  assert.equal(f.vehicleRegistrationDate, undefined)
  assert.equal(f.vehicleInspectionValidUntil?.warning, "lejart")
  assert.equal(f.vehicleColor?.value, "Sötétkék")
})

test("az adott fotóhoz nem tartozó és ismeretlen mezők kiesnek, a vezérlőkarakter és a jelölő is", () => {
  const f = normalizeFields("tulaj_lakcim", {
    ownerAddress: v("2890 Tata,\u202e <b>Minta</b> u. 1."), driverAddress: v("x utca"), gdprConsent: v("true"),
  }, "MAGANSZEMELY", true, NOW)
  assert.deepEqual(Object.keys(f), ["ownerAddress"])
  assert.ok(!/[<>\u202e]/.test(f.ownerAddress!.value))
})

test("fotólista: tulajdonos vezetett / más vezetett / cég", () => {
  assert.deepEqual(slotsForPlan(same), ["forgalmi_1", "forgalmi_2", "tulaj_szemelyi", "tulaj_lakcim", "vezeto_jogositvany"])
  assert.ok(slotsForPlan(other).includes("vezeto_lakcim"))
  assert.deepEqual(slotsForPlan(company), ["forgalmi_1", "forgalmi_2", "vezeto_jogositvany", "vezeto_lakcim"])
})

test("kiértékelés: rossz okmány, minőség", () => {
  const ans = (tipus: string, minoseg: string, mezok = {}) => ({ tipus, minoseg, mezok }) as never
  assert.deepEqual(evaluateAnswer("forgalmi_1", ans("jogositvany", "jo"), "MAGANSZEMELY"), { ok: false, code: "ROSSZ_OKMANY", detected: "jogositvany" })
  assert.equal((evaluateAnswer("tulaj_szemelyi", ans("szemelyi", "csillogo"), "MAGANSZEMELY") as { code: string }).code, "CSILLOG")
  const half = evaluateAnswer("tulaj_szemelyi", ans("szemelyi", "homalyos", { ownerName: v("Minta János") }), "MAGANSZEMELY")
  assert.ok(half.ok && half.fields.ownerName?.confidence === "ellenorizendo")
})

test("lakcímkártya: a kiolvasott cím dönt, nem a modell típus-tippje", () => {
  const ans = (tipus: string, minoseg: string, cim: string | null) =>
    evaluateAnswer("tulaj_lakcim", { tipus, minoseg, mezok: { ownerAddress: { ertek: cim, biztossag: "magas" } } } as never, "MAGANSZEMELY")
  const cim = "2890 Tata, Minta utca 1."
  const good = ans("lakcimkartya", "jo", cim)
  assert.ok(good.ok && good.fields.ownerAddress?.confidence === "biztos")
  for (const tipus of ["szemelyi", "mas"]) {
    const r = ans(tipus, "jo", cim)
    assert.ok(r.ok && r.fields.ownerAddress?.confidence === "ellenorizendo", tipus)
  }
  assert.deepEqual(ans("lakcimkartya", "jo", null), { ok: false, code: "NINCS_LAKCIM" })
  assert.deepEqual(ans("lakcimkartya", "jo", "1 800203 1234"), { ok: false, code: "NINCS_LAKCIM" }, "a személyi azonosító nem cím")
  assert.deepEqual(ans("lakcimkartya", "homalyos", null), { ok: false, code: "OLVASHATATLAN" })
  assert.deepEqual(ans("forgalmi", "jo", cim), { ok: false, code: "ROSSZ_OKMANY", detected: "forgalmi" })
})

test("összefésülés: a személyi az elsődleges, az eltérés jelezve van", () => {
  const b = "biztos" as const
  const p = buildProposals({
    forgalmi_1: { ownerName: { value: "Minta Jánosné", confidence: b }, vehiclePlate: { value: "ABC-123", confidence: b } },
    tulaj_szemelyi: { ownerName: { value: "Minta János", confidence: b } },
    vezeto_jogositvany: { driverName: { value: "MINTA JÁNOS", confidence: b } },
  }, same)
  const owner = p.find((x) => x.field === "ownerName")!
  assert.equal(owner.value, "Minta János")
  assert.equal(owner.confidence, "ellenorizendo")
  assert.deepEqual(owner.alternatives.map((a) => a.value), ["Minta Jánosné"])
  assert.ok(!p.some((x) => x.field === "driverName"))
  assert.equal(p.find((x) => x.field === "vehiclePlate")!.confidence, "biztos")
  assert.ok(sameValue("2890 Tata, Minta u. 1.", "2890 TATA Minta u 1"))
})

test("átvétel: tulajdonos = vezető szinkron, számmezők, üres érték nem ír felül", () => {
  const patch = buildFormPatch({ ownerName: "Minta János", vehicleEngineCapacity: "1598", vehiclePlate: "abc-123", vehicleColor: " " }, same, {
    ownerType: "", customerPhone: "+36301234567", ownerAddress: "Tata", vehicleColor: "Piros",
  })
  assert.equal(patch.driverName, "Minta János")
  assert.equal(patch.driverAddress, "Tata")
  assert.equal(patch.driverPhone, "+36301234567")
  assert.equal(patch.vehicleEngineCapacity, 1598)
  assert.equal(patch.vehiclePlate, "ABC-123")
  assert.ok(!("vehicleColor" in patch))
})

test("átvétel: másik vezetőnél a tulajdonostól másolt adatok törlődnek", () => {
  const patch = buildFormPatch({ driverName: "Próba Éva" }, other, { ownerType: "MAGANSZEMELY", driverSameAsOwner: true, driverName: "Minta János", driverPhone: "1" })
  assert.equal(patch.driverName, "Próba Éva")
  assert.equal(patch.driverAddress, "")
  assert.equal(patch.driverPhone, "")
  assert.equal(patch.driverSameAsOwner, false)
})

test("visszavonás: a közben átírt mezőhöz nem nyúl", () => {
  assert.deepEqual(buildUndoPatch({ a: "", b: "régi" }, { a: "1", b: "2" }, { a: "1", b: "kézzel javított" }), { a: "" })
})

test("a prompt és a séma minden fotónál pontosan a kért mezőket tartalmazza", () => {
  for (const slot of SCAN_SLOTS) {
    assert.ok(!buildPrompt(slot).includes("undefined"), slot)
    assert.deepEqual(Object.keys(buildResponseSchema(slot).properties.mezok.properties), SLOT_INFO[slot].fields)
  }
})
