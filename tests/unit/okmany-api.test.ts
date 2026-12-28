// Az /api/okmany/* végpontok végigjátszása memóriás tárral és hamis Gemini-szerverrel.
import { after, before, beforeEach, test } from "node:test"
import assert from "node:assert/strict"
import type { AddressInfo } from "node:net"
import { NextRequest, type NextResponse } from "next/server"
import sharp from "sharp"
import { createFakeGemini, SCENARIO } from "../e2e/helpers/fakeGemini.cjs"
import { MemoryScanStore } from "../../lib/okmany/store"
import { decryptJson, encryptJson } from "../../lib/okmany/crypto"
import * as sessionRoute from "../../app/api/okmany/session/route"
import * as claimRoute from "../../app/api/okmany/claim/route"
import * as scanRoute from "../../app/api/okmany/scan/route"
import * as statusRoute from "../../app/api/okmany/status/route"
import * as closeRoute from "../../app/api/okmany/close/route"
import * as staffRoute from "../../app/api/okmany/munkatars/route"

const ORIGIN = "http://localhost:3000"
const fake = createFakeGemini()
let clock = 0
const holder = globalThis as unknown as { __okmanyStore?: MemoryScanStore }
const realNow = Date.now

before(async () => {
  await new Promise<void>((r) => fake.server.listen(0, "127.0.0.1", () => r()))
  process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}`
})
after(() => {
  Date.now = realNow
  fake.server.closeAllConnections()
  fake.server.close()
})
beforeEach(() => {
  clock = 0
  Date.now = () => realNow() + clock
  Object.assign(process.env, {
    OKMANY_ENABLED: "mindenki", OKMANY_ENC_KEY: "ab".repeat(32), SESSION_SECRET: "teszt-titok", GEMINI_API_KEY: "teszt-kulcs",
    OKMANY_STAFF_CODE: "", OKMANY_DAILY_LIMIT: "",
  })
  holder.__okmanyStore = new MemoryScanStore(() => Date.now())
  fake.calls.length = 0
})

/** Egy böngésző: megjegyzi a cookie-jait. */
class Browser {
  jar = new Map<string, string>()
  async call(handler: (r: NextRequest) => Promise<NextResponse>, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await handler(new NextRequest(`${ORIGIN}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { host: "localhost:3000", origin: ORIGIN, cookie: Array.from(this.jar).map(([k, v]) => `${k}=${v}`).join("; "), ...headers },
      ...(body === undefined ? {} : { body: body instanceof Uint8Array ? body : JSON.stringify(body) }),
    } as ConstructorParameters<typeof NextRequest>[1]))
    for (const c of res.cookies.getAll()) this.jar.set(c.name, c.value)
    return { status: res.status, data: await res.json(), res }
  }
  start = (o: object = {}) => this.call(sessionRoute.POST, "/api/okmany/session", { ownerType: "MAGANSZEMELY", driverSameAsOwner: true, consent: true, ...o })
  claim = (token: string) => this.call(claimRoute.POST, "/api/okmany/claim", { token })
  scan = (role: string, slot: string, img: Uint8Array) => this.call(scanRoute.POST, `/api/okmany/scan?szerep=${role}&foto=${slot}`, img)
  status = (role = "pc") => this.call(statusRoute.GET, `/api/okmany/status?szerep=${role}`)
  close = () => this.call(closeRoute.POST, "/api/okmany/close", {})
}
const photo = async (width: number = SCENARIO.ok) =>
  new Uint8Array(await sharp({ create: { width, height: 800, channels: 3, background: "#dde" } }).withExif({ IFD0: { Copyright: "TITKOS-EXIF" } }).jpeg().toBuffer())

async function pair(o: object = {}) {
  const pc = new Browser(), phone = new Browser()
  const started = await pc.start(o)
  assert.equal(started.status, 200)
  assert.equal((await phone.claim(started.data.token)).status, 200)
  return { pc, phone, token: started.data.token as string }
}

test("teljes folyamat: telefon fotóz, csak a PC látja az adatot, lezárás után semmi nem marad", async () => {
  const { pc, phone } = await pair()
  const scan = await phone.scan("telefon", "forgalmi_1", await photo())
  assert.equal(scan.status, 200)
  assert.ok(!JSON.stringify(scan.data).includes("WVWZZZ"), "a telefon nem kap kiolvasott adatot")
  const phoneStatus = await phone.status("telefon")
  assert.deepEqual(phoneStatus.data.done, ["forgalmi_1"])
  assert.ok(!("results" in phoneStatus.data))

  const { data } = await pc.status()
  assert.equal(data.claimed, true)
  assert.equal(data.results.forgalmi_1.vehiclePlate.value, "AABB-123")
  assert.equal(data.results.forgalmi_1.vehiclePowerKw.confidence, "ellenorizendo")
  assert.equal(data.results.forgalmi_1.vehicleInspectionValidUntil.warning, "lejart")

  // A tárban csak titkosított adat van
  const id = JSON.stringify(Array.from((holder.__okmanyStore as unknown as { sessions: Map<string, unknown> }).sessions.values()))
  assert.ok(!id.includes("AABB"))

  assert.equal((await pc.close()).status, 200)
  assert.equal((await phone.scan("telefon", "tulaj_szemelyi", await photo())).status, 410)
  assert.equal((await phone.status("telefon")).status, 410)
  assert.equal((holder.__okmanyStore as unknown as { sessions: Map<string, unknown> }).sessions.size, 0)
})

test("a Gemini-kérés: kulcs fejlécben, EXIF nélküli kép, kötött séma, magas felbontás", async () => {
  const { phone } = await pair()
  await phone.scan("telefon", "tulaj_szemelyi", await photo())
  const [call] = fake.calls
  assert.equal(call.key, "teszt-kulcs")
  assert.equal(call.model, "gemini-3.5-flash-lite")
  const cfg = call.body.generationConfig
  assert.equal(cfg.responseMimeType, "application/json")
  assert.ok(cfg.responseJsonSchema)
  assert.equal(cfg.mediaResolution, "MEDIA_RESOLUTION_HIGH")
  const img = Buffer.from(call.body.contents[0].parts[1].inlineData.data, "base64")
  assert.ok(!img.includes("TITKOS-EXIF"))
})

test("hozzájárulás nélkül, idegen Origin-nel vagy kikapcsolva nem indul", async () => {
  const b = new Browser()
  assert.equal((await b.start({ consent: false })).status, 400)
  assert.equal((await b.start({ extra: 1 })).status, 400)
  assert.equal((await b.call(sessionRoute.POST, "/x", { ownerType: "CEG", driverSameAsOwner: false, consent: true }, { origin: "https://gonosz.example" })).status, 403)
  process.env.OKMANY_ENABLED = ""
  assert.equal((await b.start()).status, 503)
  assert.deepEqual((await b.call(sessionRoute.GET, "/api/okmany/session")).data, { available: false })
})

test("a második telefon nem csatlakozhat, az első újranyithatja", async () => {
  const { phone, token } = await pair()
  assert.equal((await new Browser().claim(token)).status, 409)
  assert.equal((await phone.claim(token)).status, 200)
})

test("rossz titok, hamis cookie, másik szerep, listán kívüli fotó", async () => {
  const { pc, phone, token } = await pair()
  assert.equal((await new Browser().claim(`${token.split(".")[0]}.${"x".repeat(32)}`)).status, 410)
  const thief = new Browser()
  thief.jar.set("okmany_pc", phone.jar.get("okmany_telefon")!)
  assert.equal((await thief.status()).status, 410, "a telefon cookie-ja nem jó PC-ként")
  thief.jar.set("okmany_pc", pc.jar.get("okmany_pc")!.replace(/.$/, (c) => (c === "A" ? "B" : "A")))
  assert.equal((await thief.status()).status, 410)
  assert.equal((await phone.scan("telefon", "vezeto_lakcim", await photo())).status, 400)
  assert.equal(fake.calls.length, 0)
})

test("lejárat 15 perc után", async () => {
  const { pc, phone } = await pair()
  clock = 15 * 60 * 1000 + 1000
  assert.equal((await pc.status()).status, 410)
  assert.equal((await phone.scan("telefon", "forgalmi_1", await photo())).status, 410)
})

test("új QR-kód: a régi munkamenet megszűnik, a kész fotókat nem kéri újra", async () => {
  const { pc, phone } = await pair()
  const again = await pc.start({ done: ["forgalmi_1", "tulaj_szemelyi"] })
  assert.deepEqual(again.data.slots, ["forgalmi_2", "tulaj_lakcim", "vezeto_jogositvany"])
  assert.equal((await phone.status("telefon")).status, 410)
})

test("nem kép, túl kicsi, túl nagy fájl: a fizetős hívásig el sem jut", async () => {
  const { phone } = await pair()
  assert.equal((await phone.scan("telefon", "forgalmi_1", new TextEncoder().encode("<svg onload=alert(1)>"))).data.code, "ROSSZ_KEP")
  const small = new Uint8Array(await sharp({ create: { width: 300, height: 200, channels: 3, background: "#fff" } }).png().toBuffer())
  assert.equal((await phone.scan("telefon", "forgalmi_1", small)).data.code, "KICSI_KEP")
  assert.equal((await phone.scan("telefon", "forgalmi_1", new Uint8Array(4 * 1024 * 1024 + 1))).status, 413)
  assert.equal(fake.calls.length, 0)
})

test("homályos fotó, azonosítós oldal, másik okmány", async () => {
  const { phone } = await pair()
  assert.equal((await phone.scan("telefon", "forgalmi_1", await photo(SCENARIO.blurry))).data.code, "OLVASHATATLAN")
  assert.equal((await phone.scan("telefon", "tulaj_lakcim", await photo(SCENARIO.addressBack))).data.code, "AZONOSITO_OLDAL")
  const wrong = await phone.scan("telefon", "forgalmi_1", await photo(SCENARIO.licence))
  assert.equal(wrong.data.code, "ROSSZ_OKMANY")
  assert.equal(wrong.data.alternative, "vezeto_jogositvany")
})

test("a képen lévő utasítás / többletmező és a személyi azonosító nem jut át", async () => {
  const { pc, phone } = await pair()
  await phone.scan("telefon", "forgalmi_1", await photo(SCENARIO.injected))
  const text = JSON.stringify((await pc.status()).data)
  assert.ok(!/gdprConsent|customerEmail|800203/.test(text))
})

test("munkamenetenként 12 kép, utána nincs fizetős hívás", async () => {
  const { phone } = await pair()
  const img = await photo()
  for (let i = 0; i < 12; i++) assert.equal((await phone.scan("telefon", "forgalmi_1", img)).status, 200)
  assert.equal((await phone.scan("telefon", "forgalmi_1", img)).data.code, "TUL_SOK_KEP")
  assert.equal(fake.calls.length, 12)
})

test("napi korlát: a funkció eltűnik, a kártya sem jelenik meg", async () => {
  process.env.OKMANY_DAILY_LIMIT = "1"
  const { phone, pc } = await pair()
  assert.equal((await phone.scan("telefon", "forgalmi_1", await photo())).status, 200)
  assert.equal((await phone.scan("telefon", "tulaj_szemelyi", await photo())).data.code, "SZUNETEL")
  assert.equal((await pc.call(sessionRoute.GET, "/api/okmany/session")).data.available, false)
})

test("hibás elsődleges modell: egyszer a tartalék próbálja", async () => {
  const { phone } = await pair()
  assert.equal((await phone.scan("telefon", "forgalmi_1", await photo(SCENARIO.broken))).status, 200)
  assert.deepEqual(fake.calls.map((c) => c.model), ["gemini-3.5-flash-lite", "gemini-3.6-flash"])
})

test("elfogyott egyenleg (402): szünet, nincs több hívás", async () => {
  const { phone, pc } = await pair()
  assert.equal((await phone.scan("telefon", "forgalmi_1", await photo(SCENARIO.noCredit))).data.code, "SZUNETEL")
  assert.equal((await phone.scan("telefon", "forgalmi_1", await photo())).data.code, "SZUNETEL")
  assert.equal(fake.calls.length, 1)
  assert.equal((await pc.call(sessionRoute.GET, "/api/okmany/session")).data.available, false)
})

test("munkatársi indulás: csak a kóddal azonosított gép indíthat, a telefon igen csatlakozhat", async () => {
  Object.assign(process.env, { OKMANY_ENABLED: "munkatars", OKMANY_STAFF_CODE: "muhely-kod-2026" })
  const pc = new Browser()
  assert.equal((await pc.start()).status, 503)
  const login = (kod: string) => pc.call(staffRoute.POST, "/api/okmany/munkatars", { kod })
  assert.equal((await login("rossz")).status, 401)
  assert.equal((await login("muhely-kod-2026")).status, 200)
  const started = await pc.start()
  assert.equal(started.status, 200)
  assert.equal((await new Browser().claim(started.data.token)).status, 200)
  process.env.OKMANY_STAFF_CODE = "uj-kod-2027"
  assert.equal((await pc.start()).status, 503, "kódcsere után újra azonosítani kell")
})

test("titkosítás: másik munkamenetbe másolva nem olvasható", () => {
  const enc = encryptJson({ a: 1 }, "s1:forgalmi_1")
  assert.deepEqual(decryptJson(enc, "s1:forgalmi_1"), { a: 1 })
  assert.equal(decryptJson(enc, "s2:forgalmi_1"), null)
})
