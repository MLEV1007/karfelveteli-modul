// Riasztó e-mail az üzemeltetőnek, ha a fotós kitöltés leáll. Személyes adatot nem tartalmaz.
import { Resend } from "resend"
import type { ScanStore } from "./store"

const REPEAT_SECONDS = 6 * 60 * 60

export async function alertOperator(store: ScanStore, reason: "szolgaltatas" | "napi_keret", detail: string): Promise<void> {
  console.error(JSON.stringify({ type: "okmany_riasztas", reason, detail }))
  const to = process.env.TEST_RECIPIENT_EMAIL || process.env.OKMANY_ALERT_EMAIL
  if (!to || !process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) return
  try {
    if (!(await store.setFlag(`riasztas:${reason}`, REPEAT_SECONDS))) return
    const text =
      reason === "napi_keret"
        ? "Az okmányfotós kitöltés elérte a napi képkorlátot, holnapig szünetel. A kézi kitöltés működik."
        : `Az okmányfotós kitöltés leállt, mert a Gemini elutasította a kérést (${detail}). Ellenőrizze az egyenleget és az API-kulcsot a Google AI Studio felületén. A kézi kitöltés működik.`
    const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: process.env.EMAIL_FROM,
      to,
      subject: "Kárfelvétel: az okmányfotós kitöltés szünetel",
      text,
    })
    if (error) console.error("Okmány-riasztás küldése sikertelen:", error.name)
  } catch (error) {
    console.error("Okmány-riasztás küldése sikertelen:", error instanceof Error ? error.name : "ismeretlen")
  }
}
