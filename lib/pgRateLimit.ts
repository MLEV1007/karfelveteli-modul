// Csúszóablakos kérésszámláló a meglévő Postgres-adatbázisban (TempEntry tábla).
// Az előző ablak számlálója arányosan beleszámít, így az ablakhatáron sem lehet kétszeres keretet elhasználni.
import { createHash } from "node:crypto"
import { prisma } from "./db"

export interface LimiterLike {
  limit(key: string): Promise<{ success: boolean; reset: number }>
}

export function pgSlidingWindow(prefix: string, max: number, windowSeconds: number): LimiterLike {
  const windowMs = windowSeconds * 1000
  return {
    async limit(key) {
      const now = Date.now()
      const index = Math.floor(now / windowMs)
      const reset = (index + 1) * windowMs
      // Az IP-cím nem kerül olvashatóan az adatbázisba
      const base = `${prefix}:${createHash("sha256").update(key).digest("hex").slice(0, 32)}`
      const current = `${base}:${index}`
      const previous = `${base}:${index - 1}`
      const previousWeight = (reset - now) / windowMs
      // Egyetlen atomi utasítás: takarítás, az előző ablak beszámítása és a növelés.
      // Ha a keret betelt, egy sort sem ad vissza, és a számláló sem nő.
      const rows = await prisma.$queryRaw<{ count: number }[]>`
        WITH purge AS (
          DELETE FROM "TempEntry" WHERE "key" IN (
            SELECT "key" FROM "TempEntry" WHERE "expiresAt" <= now() LIMIT 200 FOR UPDATE SKIP LOCKED
          )
        ), allowed AS (
          SELECT ${max}::int - floor(coalesce(
            (SELECT "count" FROM "TempEntry" WHERE "key" = ${previous}), 0) * ${previousWeight}::float8)::int AS n
        )
        INSERT INTO "TempEntry" AS t ("key", "count", "expiresAt")
        SELECT ${current}, 1, now() + ${windowSeconds * 2}::int * interval '1 second' FROM allowed WHERE n > 0
        ON CONFLICT ("key") DO UPDATE SET "count" = t."count" + 1
          WHERE t."count" < (SELECT n FROM allowed)
        RETURNING t."count"`
      return { success: rows.length > 0, reset }
    },
  }
}
