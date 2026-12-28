// Ideiglenes munkamenet-tár: munkamenetenként EGY Redis-hash, automatikus lejárattal.
// Fejlesztői gépen (Redis nélkül) memóriában él; élesben Redis nélkül a funkció nem érhető el.
import { Redis } from "@upstash/redis"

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

const SET_ONCE = `if redis.call('EXISTS',KEYS[1])==0 then return false end
redis.call('HSETNX',KEYS[1],ARGV[1],ARGV[2])
return redis.call('HGET',KEYS[1],ARGV[1])`
const SET_ALIVE = `if redis.call('EXISTS',KEYS[1])==0 then return 0 end
redis.call('HSET',KEYS[1],ARGV[1],ARGV[2])
return 1`
const INCR_ALIVE = `if redis.call('EXISTS',KEYS[1])==0 then return -1 end
return redis.call('HINCRBY',KEYS[1],ARGV[1],1)`
const CREATE = `redis.call('HSET',KEYS[1],unpack(ARGV,2))
redis.call('EXPIRE',KEYS[1],ARGV[1])
return 1`
const COUNT = `local n=redis.call('INCR',KEYS[1])
if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end
return n`

export class RedisScanStore implements ScanStore {
  constructor(private redis: Redis) {}
  async create(id: string, fields: Record<string, string>, ttl: number) {
    await this.redis.eval(CREATE, [key(id)], [String(ttl), ...Object.entries(fields).flat()])
  }
  async getAll(id: string) {
    // Automatikus értelmezés nélkül a kliens lapos [mező, érték, …] tömböt ad vissza (nem objektumot)
    const raw = (await this.redis.hgetall(key(id))) as unknown as string[] | Record<string, string> | null
    if (!raw) return null
    if (!Array.isArray(raw)) return raw
    if (raw.length === 0) return null
    const out: Record<string, string> = {}
    for (let i = 0; i < raw.length; i += 2) out[raw[i]] = raw[i + 1]
    return out
  }
  async setOnce(id: string, field: string, value: string) {
    return (await this.redis.eval(SET_ONCE, [key(id)], [field, value])) as string | null
  }
  async setIfAlive(id: string, field: string, value: string) {
    return Number(await this.redis.eval(SET_ALIVE, [key(id)], [field, value])) === 1
  }
  async increment(id: string, field: string) {
    const n = Number(await this.redis.eval(INCR_ALIVE, [key(id)], [field]))
    return n < 0 ? null : n
  }
  async remove(id: string) {
    await this.redis.del(key(id))
  }
  async count(k: string, ttl: number) {
    return Number(await this.redis.eval(COUNT, [misc(k)], [String(ttl)]))
  }
  async setFlag(k: string, ttl: number) {
    return (await this.redis.set(misc(k), "1", { ex: ttl, nx: true })) === "OK"
  }
  async hasFlag(k: string) {
    return (await this.redis.exists(misc(k))) === 1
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

export function getScanStore(): ScanStore | null {
  if (holder.__okmanyStore) return holder.__okmanyStore
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN
  if (url && token) {
    // Az értékeket magunk kódoljuk, az automatikus JSON-értelmezés számmá alakítaná a szövegeket
    holder.__okmanyStore = new RedisScanStore(new Redis({ url, token, automaticDeserialization: false }))
  } else if (process.env.NODE_ENV !== "production") {
    holder.__okmanyStore = new MemoryScanStore()
  } else {
    return null
  }
  return holder.__okmanyStore
}
