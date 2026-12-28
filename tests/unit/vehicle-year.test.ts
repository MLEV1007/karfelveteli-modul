import { test } from "node:test"
import assert from "node:assert/strict"
import { damageReportSchema, editReportSchema, vehicleYearSchema } from "../../lib/validation"
import { step2Schema } from "../../components/FormSteps/Step2VehicleInsurance"

const yearSchemas = {
  ügyfélűrlap: step2Schema.innerType().shape.vehicleYear,
  közös: vehicleYearSchema,
}

// A teljes sémáknál csak az évjárat hibáját nézzük, a többi kötelező mező itt lényegtelen
const yearFails = (schema: typeof damageReportSchema | typeof editReportSchema, vehicleYear: unknown) => {
  const r = schema.safeParse({ vehicleYear })
  return !r.success && r.error.issues.some((i) => i.path[0] === "vehicleYear")
}

test("évjárat: a felső határ évváltáskor magától lép, a modul újratöltése nélkül", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-28T12:00:00Z") })
  const check = (year: number, ok: boolean) => {
    for (const [name, schema] of Object.entries(yearSchemas)) {
      assert.equal(schema.safeParse(year).success, ok, `${name}: ${year}`)
    }
    assert.equal(yearFails(damageReportSchema, year), !ok, `beküldés: ${year}`)
    assert.equal(yearFails(editReportSchema, year), !ok, `admin szerkesztés: ${year}`)
  }
  check(2026, true)
  check(2027, true)
  check(2028, false)

  t.mock.timers.setTime(new Date("2027-01-02T12:00:00Z").getTime())
  check(2027, true)
  check(2028, true)
  check(2029, false)
})

test("évjárat: alsó határ, szöveges érték és üresen hagyott mező változatlan", () => {
  for (const schema of Object.values(yearSchemas)) {
    assert.ok(!schema.safeParse(1969).success)
    assert.ok(schema.safeParse(1970).success)
    assert.equal(schema.parse("2018"), 2018)
    assert.ok(schema.safeParse(undefined).success)
  }
})
