"use client"

import { useEffect, useRef, useState } from "react"
import Button from "@/components/ui/Button"
import Card from "@/components/ui/Card"
import type { ScanSlot } from "@/lib/okmany/slots"
import { claimSession, fetchStatus, type ApiFailure } from "./api"
import PhotoCapture from "./PhotoCapture"

type View =
  | { name: "loading" }
  | { name: "start" }
  | { name: "capture"; slots: ScanSlot[] }
  | { name: "finished" }
  | { name: "message"; title: string; text: string }

const NO_LINK: View = {
  name: "message",
  title: "Olvassa be a QR-kódot",
  text: "Ez az oldal a számítógépen megjelenő QR-kóddal nyílik meg. Kérjen ott kódot, és olvassa be a telefon kamerájával.",
}

export default function PhonePage() {
  const [view, setView] = useState<View>({ name: "loading" })
  const [done, setDone] = useState<ScanSlot[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const tokenRef = useRef<string | null>(null)

  const showFailure = (f: ApiFailure) =>
    setView({ name: "message", title: f.code === "SZUNETEL" ? "Most nem elérhető" : "Ez a link már nem használható", text: f.message })

  useEffect(() => {
    let cancelled = false
    const open = async () => {
      const match = /^#k=([A-Za-z0-9_.-]{20,100})$/.exec(window.location.hash)
      if (match) {
        tokenRef.current = match[1]
        // A titok azonnal eltűnik a címsorból és az előzményekből
        window.history.replaceState(null, "", window.location.pathname)
      }
      if (tokenRef.current) {
        setView({ name: "start" })
        return
      }
      // Frissítés után: ha a telefon már csatlakozott, ott folytatja
      const status = await fetchStatus("telefon")
      if (cancelled) return
      if (status.ok) {
        setDone(status.done)
        setView({ name: "capture", slots: status.slots })
      } else setView(NO_LINK)
    }
    void open()
    // Ugyanazon a lapon beolvasott új QR-kód
    window.addEventListener("hashchange", open)
    return () => {
      cancelled = true
      window.removeEventListener("hashchange", open)
    }
  }, [])

  const start = async () => {
    if (!tokenRef.current) return
    setBusy(true)
    setError(null)
    const result = await claimSession(tokenRef.current)
    setBusy(false)
    if (result.ok) {
      tokenRef.current = null
      setDone(result.done)
      setView({ name: "capture", slots: result.slots })
    } else if (result.code === "LEJART" || result.code === "FOGLALT" || result.code === "SZUNETEL") {
      tokenRef.current = null
      showFailure(result)
    } else setError(result.code === "HALOZAT" ? "Nincs kapcsolat. Próbálja újra, ha van internet." : result.message)
  }

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-950 px-4 py-6">
      <div className="max-w-md mx-auto">
        <Card>
          <div className="flex flex-col gap-4">
            {view.name === "loading" && <p className="text-sm text-gray-700 dark:text-gray-300">Betöltés…</p>}

            {view.name === "start" && (
              <>
                <h1 className="text-lg font-bold text-gray-900 dark:text-gray-100">Fotózza le az okmányokat</h1>
                <p className="text-sm text-gray-700 dark:text-gray-300">
                  Egyenként kérjük őket. Az adatok a számítógépen jelennek meg, ott lehet ellenőrizni és javítani.
                </p>
                <ul className="text-sm text-gray-700 dark:text-gray-300 list-disc pl-5 flex flex-col gap-1">
                  <li>Tegye az okmányt sötét, egyszínű felületre.</li>
                  <li>Ne használjon vakut, és kerülje a becsillanást.</li>
                  <li>Az okmány töltse ki a képet.</li>
                </ul>
                {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
                <Button fullWidth onClick={start} loading={busy}>Kezdés</Button>
              </>
            )}

            {view.name === "capture" && (
              <>
                <h1 className="sr-only">Okmányok fotózása</h1>
                <PhotoCapture
                  role="telefon"
                  camera
                  slots={view.slots}
                  done={done}
                  onDone={(slot) => setDone((d) => (d.includes(slot) ? d : [...d, slot]))}
                  onFinish={() => setView({ name: "finished" })}
                  finishLabel="Kész"
                  onSessionLost={showFailure}
                />
              </>
            )}

            {view.name === "finished" && (
              <div role="status">
                <h1 className="text-lg font-bold text-gray-900 dark:text-gray-100">Kész, folytassa a számítógépen</h1>
                <p className="mt-2 text-sm text-gray-700 dark:text-gray-300">Ezt az oldalt bezárhatja.</p>
              </div>
            )}

            {view.name === "message" && (
              <>
                <h1 className="text-lg font-bold text-gray-900 dark:text-gray-100">{view.title}</h1>
                <p className="text-sm text-gray-700 dark:text-gray-300">{view.text}</p>
              </>
            )}
          </div>
        </Card>
      </div>
    </main>
  )
}
