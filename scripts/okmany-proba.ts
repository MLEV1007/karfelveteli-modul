// Pontossági próba: valódi okmányfotók kiolvasása ugyanazzal a kóddal, amit az éles rendszer használ.
// Az űrlaphoz és az adatbázishoz nem nyúl. FIZETŐS Gemini-hívásokat indít (fotónként kb. 0,2–0,4 cent).
//
// Futtatás:  npx tsx --env-file=.env.local scripts/okmany-proba.ts <mappa> [--modell=<név>] [--reszletes]
//
// A mappa a REPÓN KÍVÜL legyen. Tartalma:
//   - fotók:  <fotó típusa>__<bármi>.jpg, pl. forgalmi_1__golf.jpg, tulaj_szemelyi__1.jpg
//     típusok: forgalmi_1, forgalmi_2, tulaj_szemelyi, tulaj_lakcim, vezeto_jogositvany, vezeto_lakcim
//   - elvart.json: a helyes adatok, pl.
//     { "forgalmi_1__golf.jpg": { "vehiclePlate": "AABB-123", "vehicleVin": "WVWZZZ1KZAW000001" } }
//     Amit nem ad meg, azt a próba "nincs elvárt érték" jelzéssel kihagyja a pontszámból.
// Alapból csak talált/hibás eredményt ír ki; a --reszletes a kiolvasott értékeket is (személyes adat!).
import fs from "fs"
import path from "path"
import { evaluateAnswer } from "../lib/okmany/evaluate"
import { GeminiScanError, readDocument } from "../lib/okmany/gemini"
import { geminiModels } from "../lib/okmany/config"
import { prepareImage } from "../lib/okmany/image"
import { SCAN_SLOTS, SLOT_INFO, type ScanField, type ScanSlot } from "../lib/okmany/slots"

const PRICE_IN = Number(process.env.OKMANY_PROBA_AR_BE ?? 0.3) // dollár / 1M token
const PRICE_OUT = Number(process.env.OKMANY_PROBA_AR_KI ?? 2.5)

const GROUPS: [string, number, ScanField[]][] = [
  ["Rendszám, alvázszám, okmányszám", 95, ["vehiclePlate", "vehicleVin", "idOrTaxNumber", "driverLicenseNumber"]],
  ["Dátumok", 95, ["driverBirthDate", "driverLicenseValidUntil", "vehicleRegistrationDate", "vehicleInspectionValidUntil"]],
  ["Nevek és címek", 90, ["ownerName", "ownerAddress", "driverName", "driverAddress"]],
]

const exact = (s: string) => s.normalize("NFC").replace(/[\s.,-]/g, "").toLocaleLowerCase("hu")

async function main() {
  const args = process.argv.slice(2)
  const dir = args.find((a) => !a.startsWith("--"))
  const model = args.find((a) => a.startsWith("--modell="))?.split("=")[1] ?? geminiModels()[0]
  const verbose = args.includes("--reszletes")
  if (!dir || !fs.existsSync(dir)) throw new Error("Adja meg a fotók mappáját (lásd a fájl elején).")
  if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY hiányzik a .env.local fájlból.")

  const expectedPath = path.join(dir, "elvart.json")
  const expected: Record<string, Partial<Record<ScanField, string>>> = fs.existsSync(expectedPath)
    ? JSON.parse(fs.readFileSync(expectedPath, "utf8"))
    : {}
  const files = fs.readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort()
  const stat = new Map<ScanField, { ok: number; total: number }>()
  const times: number[] = []
  let sureWrong = 0
  let sure = 0
  let cost = 0

  for (const file of files) {
    const slot = file.split("__")[0] as ScanSlot
    if (!SCAN_SLOTS.includes(slot)) {
      console.log(`? ${file}: ismeretlen fotótípus a névben, kihagyva`)
      continue
    }
    const want = expected[file] ?? {}
    const started = Date.now()
    let fields: Partial<Record<ScanField, { value: string; confidence: string }>> = {}
    let outcome = "ok"
    try {
      const { answer, usage } = await readDocument(slot, await prepareImage(fs.readFileSync(path.join(dir, file))), [model])
      cost += (usage.inputTokens * PRICE_IN + usage.outputTokens * PRICE_OUT) / 1e6
      const result = evaluateAnswer(slot, answer, "MAGANSZEMELY")
      if (result.ok) fields = result.fields
      else outcome = result.code
    } catch (error) {
      outcome = error instanceof GeminiScanError ? error.code : error instanceof Error ? error.message : "hiba"
    }
    const ms = Date.now() - started
    times.push(ms)
    console.log(`\n${file} — ${outcome}, ${(ms / 1000).toFixed(1)} mp`)

    for (const field of SLOT_INFO[slot].fields) {
      const got = fields[field]
      const correct = want[field]
      if (correct === undefined) {
        if (got) console.log(`   · ${field}: nincs elvárt érték${verbose ? ` (kiolvasva: ${got.value})` : ""}`)
        continue
      }
      const ok = !!got && exact(got.value) === exact(correct)
      const s = stat.get(field) ?? { ok: 0, total: 0 }
      stat.set(field, { ok: s.ok + (ok ? 1 : 0), total: s.total + 1 })
      if (got?.confidence === "biztos") {
        sure++
        if (!ok) sureWrong++
      }
      console.log(
        `   ${ok ? "✓" : "✗"} ${field}${got ? ` [${got.confidence}]` : " (nem olvasta ki)"}${verbose && !ok ? `  elvárt: ${correct}  kapott: ${got?.value ?? "–"}` : ""}`
      )
    }
  }

  console.log(`\n=== Összesítés (${model}, ${times.length} fotó) ===`)
  for (const [label, goal, fields] of GROUPS) {
    const sum = fields.reduce((a, f) => ({ ok: a.ok + (stat.get(f)?.ok ?? 0), total: a.total + (stat.get(f)?.total ?? 0) }), { ok: 0, total: 0 })
    if (sum.total === 0) console.log(`${label}: nincs elvárt érték, nem mérhető`)
    else {
      const pct = (100 * sum.ok) / sum.total
      console.log(`${label}: ${pct.toFixed(0)}% (${sum.ok}/${sum.total}), cél ${goal}% → ${pct >= goal ? "megvan" : "NEM éri el"}`)
    }
  }
  if (sure > 0) console.log(`Biztosnak jelzett, de hibás: ${((100 * sureWrong) / sure).toFixed(1)}% (${sureWrong}/${sure}), cél legfeljebb 1%`)
  if (times.length > 0) {
    times.sort((a, b) => a - b)
    console.log(`Válaszidő: középérték ${(times[Math.floor(times.length / 2)] / 1000).toFixed(1)} mp, leglassabb ${(times[times.length - 1] / 1000).toFixed(1)} mp, cél 8 mp`)
    console.log(`Becsült költség: ${cost.toFixed(4)} dollár (${((100 * cost) / times.length).toFixed(3)} cent/fotó)`)
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
