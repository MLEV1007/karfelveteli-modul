import { NextRequest, NextResponse } from "next/server"
import { clientIp } from "./clientIp"
import { pgSlidingWindow, type LimiterLike } from "./pgRateLimit"

export type { LimiterLike }

// IP alapú (NEM token alapú), hogy lejárt/idegen tokennel se lehessen spammelni.
// Minden limiter külön kulcs-előtagot (prefix) kap, így a számlálók függetlenek.
const MINUTE = 60
const HOUR = 60 * MINUTE

/** A számlálók a Postgres-adatbázisban élnek; fejlesztői gépen nincs korlátozás. */
function createLimiter(prefix: string, max: number, windowSeconds: number): LimiterLike | null {
  return process.env.NODE_ENV === "production" ? pgSlidingWindow(prefix, max, windowSeconds) : null
}

// Max 10 kérés / IP / óra
const ratelimit = createLimiter("rl:bekuldes", 10, HOUR)

// Kliens-oldali hibanapló: szigorúbb, külön kulcs — 20 kérés / IP / 10 perc.
const clientLogRatelimit = createLimiter("rl:client-log", 20, 10 * MINUTE)

async function enforce(
  limiter: LimiterLike | null,
  req: NextRequest,
  tooManyMessage: string
): Promise<NextResponse | null> {
  if (!limiter) {
    if (process.env.NODE_ENV === "production") {
      console.error(
        "Rate limiting blokkolva: nincs elérhető számláló élő környezetben"
      )
      return NextResponse.json(
        { error: "A szolgáltatás átmenetileg nem elérhető." },
        { status: 503 }
      )
    }
    console.warn("Rate limiting kihagyva (dev mode)")
    return null
  }

  // Nem a teljes XFF-sztring (hamisítható, kulcsonként változó): lásd clientIp()
  const ip = clientIp(req) ?? "127.0.0.1"
  const { success } = await limiter.limit(ip)

  if (!success) {
    return NextResponse.json({ error: tooManyMessage }, { status: 429 })
  }

  return null
}

/**
 * Visszaad egy NextResponse-t, ha a kérést el kell utasítani, vagy null-t, ha
 * folytatható. Élesben FAIL-CLOSED: ha a Redis konfiguráció hiányzik vagy
 * hibás, az endpoint 503-at ad — soha nem enged át kérést védelem nélkül.
 * Dev-ben (NODE_ENV !== "production") warn + átengedés, hogy lokálisan ne
 * kelljen Upstash-t beállítani.
 */
export async function enforceRateLimit(req: NextRequest): Promise<NextResponse | null> {
  return enforce(ratelimit, req, "Túl sok kérés. Kérjük várjon egy órát.")
}

/** Ugyanaz, mint az enforceRateLimit, de a kliens-hibanapló szigorúbb, külön limitjével. */
export async function enforceClientLogRateLimit(req: NextRequest): Promise<NextResponse | null> {
  return enforce(clientLogRatelimit, req, "Túl sok kérés.")
}

// ---------------------------------------------------------------------------------------------
// Admin bejelentkezés (jelszó- és 2FA-lépés): külön kulcs-előtagok, a meglévő limitek érintetlenek.
// Három limiter: (1) SZIGORÚ: IP + fiók kulcs (5 / 15 perc) — a támadó IP-jét zárja ki, a valódi admint nem;
// (2) fiók-szintű, engedékeny (20 / 15 perc) — csak elosztott találgatás ellen, így egy idegen nem tudja
// kizárni a valódi admint; (3) IP-szintű (10 / 15 perc). Fail-closed élesben (és ha az adatbázis hibázik).
// ---------------------------------------------------------------------------------------------
const adminLoginPairLimiter = createLimiter("rl:admin-login-pair", 5, 15 * MINUTE)
const adminLoginAccountLimiter = createLimiter("rl:admin-login-acct2", 20, 15 * MINUTE)
const adminLoginIpLimiter = createLimiter("rl:admin-login-ip", 10, 15 * MINUTE)
const admin2faPairLimiter = createLimiter("rl:admin-2fa-pair", 5, 15 * MINUTE)
const admin2faAccountLimiter = createLimiter("rl:admin-2fa-acct2", 20, 15 * MINUTE)
const admin2faIpLimiter = createLimiter("rl:admin-2fa-ip", 10, 15 * MINUTE)

export type AdminAuthScope = "login" | "2fa"

export interface AdminAuthLimiters {
  pair: LimiterLike | null
  account: LimiterLike | null
  ip: LimiterLike | null
}

const ADMIN_AUTH_LIMITERS: Record<AdminAuthScope, AdminAuthLimiters> = {
  login: { pair: adminLoginPairLimiter, account: adminLoginAccountLimiter, ip: adminLoginIpLimiter },
  "2fa": { pair: admin2faPairLimiter, account: admin2faAccountLimiter, ip: admin2faIpLimiter },
}

/**
 * Visszaad egy NextResponse-t (429/503), ha a kérést el kell utasítani, különben null.
 * `accountKey`: login esetén az e-mail (kisbetűs) SHA-256 hash-e, 2fa esetén az adminId — nyers e-mail nem
 * kerül a tárba. `ip` null esetén közös "unknown" vödör. A `limiters` paraméter teszteléshez cserélhető.
 */
export async function enforceAdminAuthRateLimit(
  scope: AdminAuthScope,
  ip: string | null,
  accountKey: string,
  limiters: AdminAuthLimiters = ADMIN_AUTH_LIMITERS[scope]
): Promise<NextResponse | null> {
  const { pair, account, ip: byIp } = limiters

  if (!pair || !account || !byIp) {
    if (process.env.NODE_ENV === "production") {
      console.error(
        "Admin rate limiting blokkolva: nincs elérhető számláló élő környezetben"
      )
      return NextResponse.json(
        { error: "A szolgáltatás átmenetileg nem elérhető." },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      )
    }
    console.warn("Admin rate limiting kihagyva (dev mode)")
    return null
  }

  const ipPart = ip ?? "unknown"
  try {
    const results = await Promise.all([
      pair.limit(`${scope}:${ipPart}:${accountKey}`),
      account.limit(`${scope}:${accountKey}`),
      byIp.limit(`${scope}:${ipPart}`),
    ])
    const failed = results.filter((r) => !r.success)
    if (failed.length > 0) {
      const reset = Math.max(...failed.map((r) => r.reset))
      const retryAfter = Math.max(1, Math.ceil((reset - Date.now()) / 1000))
      return NextResponse.json(
        { error: "Túl sok próbálkozás. Kérjük, próbálja újra később." },
        { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(retryAfter) } }
      )
    }
  } catch (error) {
    console.error("Admin rate limit hiba (fail-closed):", error instanceof Error ? error.name : "ismeretlen")
    return NextResponse.json(
      { error: "A szolgáltatás átmenetileg nem elérhető." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    )
  }
  return null
}

// ---------------------------------------------------------------------------------------------
// Okmányfotós kitöltés: külön kulcs-előtagok. Az indítási korlát szándékosan bő, mert a műhelyben
// sok ügyfél ugyanarról az IP-címről (közös wifi) érkezik; a költséget a munkamenetenkénti és a
// napi képkorlát fogja vissza (lib/okmany/config.ts).
// ---------------------------------------------------------------------------------------------
const okmanyStartLimiter = createLimiter("rl:okmany-start", 30, HOUR)
const okmanyClaimLimiter = createLimiter("rl:okmany-claim", 60, HOUR)
const okmanyStaffLimiter = createLimiter("rl:okmany-staff", 5, 15 * MINUTE)

const OKMANY_LIMITERS = { start: okmanyStartLimiter, claim: okmanyClaimLimiter, staff: okmanyStaffLimiter }

export async function enforceOkmanyRateLimit(
  req: NextRequest,
  scope: keyof typeof OKMANY_LIMITERS
): Promise<NextResponse | null> {
  return enforce(OKMANY_LIMITERS[scope], req, "Túl sok kérés érkezett. Várjon egy kicsit, vagy töltse ki kézzel az adatokat.")
}
