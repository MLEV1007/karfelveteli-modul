// Titkosítás (AES-256-GCM) a Redisben ideiglenesen tárolt adatokhoz, és aláírt cookie-értékek.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "crypto"

function encKey(): Buffer {
  const hex = process.env.OKMANY_ENC_KEY ?? ""
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("OKMANY_ENC_KEY hiányzik vagy érvénytelen")
  return Buffer.from(hex, "hex")
}

/** `context` (munkamenet + fotó) hitelesítve van: egy érték nem másolható át másik munkamenetbe. */
export function encryptJson(data: unknown, context: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", encKey(), iv)
  cipher.setAAD(Buffer.from(context))
  const body = Buffer.concat([cipher.update(JSON.stringify(data), "utf8"), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")
}

export function decryptJson<T>(encoded: string, context: string): T | null {
  try {
    const buf = Buffer.from(encoded, "base64url")
    const decipher = createDecipheriv("aes-256-gcm", encKey(), buf.subarray(0, 12))
    decipher.setAAD(Buffer.from(context))
    decipher.setAuthTag(buf.subarray(12, 28))
    return JSON.parse(Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8")) as T
  } catch {
    return null
  }
}

export const sha256 = (value: string): string => createHash("sha256").update(value).digest("base64url")
export const randomToken = (bytes: number): string => randomBytes(bytes).toString("base64url")

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function sign(payload: string): string {
  const secret = process.env.SESSION_SECRET
  if (!secret) throw new Error("SESSION_SECRET hiányzik az environment-ből")
  // Külön előtag: ez az aláírás nem használható fel a munkalap-cookie-khoz (és fordítva)
  return createHmac("sha256", secret).update(`okmany:${payload}`).digest("base64url")
}

export function signCookie(data: Record<string, string | number>): string {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url")
  return `${payload}.${sign(payload)}`
}

export function readCookie(value: string | undefined): Record<string, unknown> | null {
  if (!value) return null
  const dot = value.lastIndexOf(".")
  if (dot < 1) return null
  const payload = value.slice(0, dot)
  try {
    if (!safeEqual(value.slice(dot + 1), sign(payload))) return null
    const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as Record<string, unknown>
    return typeof data.exp === "number" && data.exp > Date.now() ? data : null
  } catch {
    return null
  }
}
