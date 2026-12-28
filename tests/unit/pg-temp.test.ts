// A TempEntry táblára épülő kérésszámláló és munkamenet-tár, VALÓDI Postgres-szel.
// Futtatás: TEST_DATABASE_URL=postgresql://… npx tsx --test tests/unit/pg-temp.test.ts (soha ne az éles adatbázissal!)
import { after, beforeEach, test } from "node:test"
import assert from "node:assert/strict"

const url = process.env.TEST_DATABASE_URL
const options = { skip: url ? false : "nincs TEST_DATABASE_URL" }
if (url) process.env.DATABASE_URL = url

const load = async () => ({
  ...(await import("../../lib/db")),
  ...(await import("../../lib/pgRateLimit")),
  ...(await import("../../lib/okmany/store")),
})
const realNow = Date.now
beforeEach(async () => {
  Date.now = realNow
  if (url) await (await load()).prisma.tempEntry.deleteMany()
})
after(async () => {
  Date.now = realNow
  if (url) await (await load()).prisma.$disconnect()
})

test("számláló: a keret betelik, kulcsonként és előtagonként külön, az IP nem olvasható", options, async () => {
  const { pgSlidingWindow, prisma } = await load()
  const a = pgSlidingWindow("rl:a", 3, 3600)
  Date.now = () => 1_800_000_000_000 // ablak közepe, hogy a teszt ne essen határra
  for (let i = 0; i < 3; i++) assert.equal((await a.limit("1.2.3.4")).success, true)
  const blocked = await a.limit("1.2.3.4")
  assert.equal(blocked.success, false)
  assert.ok(blocked.reset > Date.now())
  assert.equal((await a.limit("5.6.7.8")).success, true)
  assert.equal((await pgSlidingWindow("rl:b", 3, 3600).limit("1.2.3.4")).success, true)
  assert.ok(!JSON.stringify(await prisma.tempEntry.findMany()).includes("1.2.3.4"))
})

test("számláló: párhuzamos kérésekkel sem léphető túl", options, async () => {
  const { pgSlidingWindow } = await load()
  const l = pgSlidingWindow("rl:p", 10, 3600)
  Date.now = () => 1_800_000_000_000
  const results = await Promise.all(Array.from({ length: 40 }, () => l.limit("ip")))
  assert.equal(results.filter((r) => r.success).length, 10)
})

test("számláló: az előző ablak arányosan beszámít", options, async () => {
  const { pgSlidingWindow } = await load()
  const l = pgSlidingWindow("rl:w", 10, 3600)
  const start = 3600_000 * 500_000
  Date.now = () => start + 1000
  for (let i = 0; i < 10; i++) assert.equal((await l.limit("ip")).success, true)
  Date.now = () => start + 3600_000 + 1_800_000 // a következő ablak fele: 5 még számít, 5 szabad
  let ok = 0
  for (let i = 0; i < 10; i++) if ((await l.limit("ip")).success) ok++
  assert.equal(ok, 5)
})

test("számláló: a lejárt sorokat takarítja", options, async () => {
  const { pgSlidingWindow, prisma } = await load()
  await prisma.tempEntry.create({ data: { key: "okm:s:regi", fields: { "r:x": "titok" }, expiresAt: new Date(realNow() - 1000) } })
  await pgSlidingWindow("rl:t", 5, 60).limit("ip")
  assert.equal(await prisma.tempEntry.findUnique({ where: { key: "okm:s:regi" } }), null)
})

test("munkamenet-tár: létrehozás, egyszeri lefoglalás, írás, számlálás, törlés", options, async () => {
  const { PgScanStore } = await load()
  const s = new PgScanStore()
  assert.equal(await s.getAll("a"), null)
  await s.create("a", { meta: '{"é":"\\"x"}' }, 60)
  assert.deepEqual(await s.getAll("a"), { meta: '{"é":"\\"x"}' })
  const claims = await Promise.all(Array.from({ length: 10 }, (_, i) => s.setOnce("a", "claim", `t${i}`)))
  assert.equal(new Set(claims).size, 1, "csak egy telefon nyerhet")
  assert.equal(await s.setIfAlive("a", "r:forgalmi_1", "123"), true)
  const counts = await Promise.all(Array.from({ length: 12 }, () => s.increment("a", "kepek")))
  assert.deepEqual(counts.sort((x, y) => x! - y!), Array.from({ length: 12 }, (_, i) => i + 1))
  assert.equal((await s.getAll("a"))!["r:forgalmi_1"], "123")
  await s.remove("a")
  assert.equal(await s.getAll("a"), null)
  assert.equal(await s.setOnce("a", "claim", "x"), null)
  assert.equal(await s.setIfAlive("a", "b", "x"), false)
  assert.equal(await s.increment("a", "kepek"), null)
})

test("munkamenet-tár: a lejárt sor nem él, a számláló és a jelző újraindul", options, async () => {
  const { PgScanStore, prisma } = await load()
  const s = new PgScanStore()
  await s.create("b", { meta: "{}" }, 60)
  assert.equal(await s.count("nap", 60), 1)
  assert.equal(await s.count("nap", 60), 2)
  assert.equal(await s.setFlag("szunet", 60), true)
  assert.equal(await s.setFlag("szunet", 60), false)
  assert.equal(await s.hasFlag("szunet"), true)
  await prisma.tempEntry.updateMany({ data: { expiresAt: new Date(realNow() - 1000) } })
  assert.equal(await s.getAll("b"), null)
  assert.equal(await s.setIfAlive("b", "x", "y"), false)
  assert.equal(await s.hasFlag("szunet"), false)
  assert.equal(await s.setFlag("szunet", 60), true)
  assert.equal(await s.count("nap", 60), 1)
})
