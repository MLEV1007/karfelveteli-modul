// Ideiglenes munkamenet-tár: munkamenetenként EGY sor a TempEntry táblában, lejárattal.
// Fejlesztői gépen memóriában él, élesben a Postgres-adatbázisban.
import { prisma } from "../db"

export interface ScanStore {
  create(id: string, fields: Record<string, string>, ttlSeconds: number): Promise<void>
  getAll(id: string): Promise<Record<string, string> | null>
  /** Csak akkor ír, ha a munkamenet él ÉS a mező még üres. A mező tényleges értékét adja vissza (null: nincs munkamenet). */
  setOnce(id: string, field: string, value: string): Promise<string | null>
  /** Csak élő munkamenetbe ír, így lezárás után nem jön vissza adat. */
  setIfAlive(id: string, field: string, value: string): Promise<boolean>
  /** Növeli a számlálót élő munkamenetnél; null, ha a munkamenet már nincs meg. */
  increment(id: string, field: string): Promise<number | null>
  remove(id: string): Promise<void>
  /** Önálló, lejáró számláló (pl. napi keret). */
  count(key: string, ttlSeconds: number): Promise<number>
  /** Lejáró jelző; true, ha most jött létre. */
  setFlag(key: string, ttlSeconds: number): Promise<boolean>
  hasFlag(key: string): Promise<boolean>
}

const key = (id: string) => `okm:s:${id}`
const misc = (k: string) => `okm:x:${k}`

type FieldsRow = { fields: Record<string, string> }

/** A lejárt sort minden művelet nem létezőnek tekinti; a fizikai törlést a kérésszámláló végzi (lib/pgRateLimit.ts). */
export class PgScanStore implements ScanStore {
  async create(id: string, fields: Record<string, string>, ttl: number) {
    await prisma.$executeRaw`
      INSERT INTO "TempEntry" ("key", "fields", "expiresAt")
      VALUES (${key(id)}, ${JSON.stringify(fields)}::jsonb, now() + ${ttl}::int * interval '1 second')`
  }
  async getAll(id: string) {
    const rows = await prisma.$queryRaw<FieldsRow[]>`
      SELECT "fields" FROM "TempEntry" WHERE "key" = ${key(id)} AND "expiresAt" > now()`
    return rows[0]?.fields ?? null
  }
  async setOnce(id: string, field: string, value: string) {
    // Az összefűzésnél a jobb oldal nyer, ezért a már meglévő érték marad
    const rows = await prisma.$queryRaw<{ value: string }[]>`
      UPDATE "TempEntry" SET "fields" = jsonb_build_object(${field}::text, ${value}::text) || "fields"
      WHERE "key" = ${key(id)} AND "expiresAt" > now()
      RETURNING "fields" ->> ${field}::text AS value`
    return rows[0]?.value ?? null
  }
  async setIfAlive(id: string, field: string, value: string) {
    const changed = await prisma.$executeRaw`
      UPDATE "TempEntry" SET "fields" = "fields" || jsonb_build_object(${field}::text, ${value}::text)
      WHERE "key" = ${key(id)} AND "expiresAt" > now()`
    return changed === 1
  }
  async increment(id: string, field: string) {
    const rows = await prisma.$queryRaw<{ value: string }[]>`
      UPDATE "TempEntry" SET "fields" = "fields" ||
        jsonb_build_object(${field}::text, (coalesce(("fields" ->> ${field}::text)::int, 0) + 1)::text)
      WHERE "key" = ${key(id)} AND "expiresAt" > now()
      RETURNING "fields" ->> ${field}::text AS value`
    return rows[0] ? Number(rows[0].value) : null
  }
  async remove(id: string) {
    await prisma.$executeRaw`DELETE FROM "TempEntry" WHERE "key" = ${key(id)}`
  }
  async count(k: string, ttl: number) {
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO "TempEntry" AS t ("key", "count", "expiresAt")
      VALUES (${misc(k)}, 1, now() + ${ttl}::int * interval '1 second')
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN t."expiresAt" <= now() THEN 1 ELSE t."count" + 1 END,
        "expiresAt" = CASE WHEN t."expiresAt" <= now() THEN excluded."expiresAt" ELSE t."expiresAt" END
      RETURNING t."count"`
    return rows[0].count
  }
  async setFlag(k: string, ttl: number) {
    const changed = await prisma.$executeRaw`
      INSERT INTO "TempEntry" AS t ("key", "expiresAt")
      VALUES (${misc(k)}, now() + ${ttl}::int * interval '1 second')
      ON CONFLICT ("key") DO UPDATE SET "expiresAt" = excluded."expiresAt" WHERE t."expiresAt" <= now()`
    return changed === 1
  }
  async hasFlag(k: string) {
    const rows = await prisma.$queryRaw<unknown[]>`
      SELECT 1 FROM "TempEntry" WHERE "key" = ${misc(k)} AND "expiresAt" > now()`
    return rows.length > 0
  }
}

export class MemoryScanStore implements ScanStore {
  private sessions = new Map<string, { fields: Record<string, string>; exp: number }>()
  private values = new Map<string, { n: number; exp: number }>()
  constructor(private now: () => number = Date.now) {}

  private live(id: string) {
    const s = this.sessions.get(id)
    if (s && s.exp <= this.now()) {
      this.sessions.delete(id)
      return undefined
    }
    return s
  }
  private liveValue(k: string) {
    const v = this.values.get(k)
    return v && v.exp > this.now() ? v : undefined
  }
  async create(id: string, fields: Record<string, string>, ttl: number) {
    this.sessions.set(id, { fields: { ...fields }, exp: this.now() + ttl * 1000 })
  }
  async getAll(id: string) {
    const s = this.live(id)
    return s ? { ...s.fields } : null
  }
  async setOnce(id: string, field: string, value: string) {
    const s = this.live(id)
    if (!s) return null
    s.fields[field] ??= value
    return s.fields[field]
  }
  async setIfAlive(id: string, field: string, value: string) {
    const s = this.live(id)
    if (s) s.fields[field] = value
    return !!s
  }
  async increment(id: string, field: string) {
    const s = this.live(id)
    if (!s) return null
    const n = Number(s.fields[field] ?? 0) + 1
    s.fields[field] = String(n)
    return n
  }
  async remove(id: string) {
    this.sessions.delete(id)
  }
  async count(k: string, ttl: number) {
    const v = this.liveValue(k) ?? { n: 0, exp: this.now() + ttl * 1000 }
    v.n++
    this.values.set(k, v)
    return v.n
  }
  async setFlag(k: string, ttl: number) {
    if (this.liveValue(k)) return false
    this.values.set(k, { n: 1, exp: this.now() + ttl * 1000 })
    return true
  }
  async hasFlag(k: string) {
    return !!this.liveValue(k)
  }
}

// A dev szerver útvonalanként külön modulpéldányt tölthet be, ezért a tár a globalThis-en él
const holder = globalThis as unknown as { __okmanyStore?: ScanStore }

export function getScanStore(): ScanStore {
  return (holder.__okmanyStore ??= process.env.NODE_ENV === "production" ? new PgScanStore() : new MemoryScanStore())
}
