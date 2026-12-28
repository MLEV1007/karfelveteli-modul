"use client"

import { useState } from "react"
import Button from "@/components/ui/Button"
import Card from "@/components/ui/Card"
import Input from "@/components/ui/Input"

/** Belső indulás: a műhely gépe egyszer megadja a kódot, utána látja a fotós kitöltést az űrlapon. */
export default function StaffDeviceForm() {
  const [kod, setKod] = useState("")
  const [state, setState] = useState<"" | "busy" | "ok">("")
  const [error, setError] = useState("")

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setState("busy")
    setError("")
    try {
      const res = await fetch("/api/okmany/munkatars", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kod }),
      })
      if (res.ok) {
        setState("ok")
        return
      }
      setError((await res.json().catch(() => null))?.error ?? "Nem sikerült, próbálja újra.")
    } catch {
      setError("Nincs kapcsolat, próbálja újra.")
    }
    setState("")
  }

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-950 px-4 py-8">
      <div className="max-w-md mx-auto">
        <Card>
          <h1 className="text-lg font-bold text-gray-900 dark:text-gray-100 mb-3">Műhely eszközének beállítása</h1>
          {state === "ok" ? (
            <p role="status" className="text-sm text-gray-700 dark:text-gray-300">
              Kész. Ezen az eszközön mostantól megjelenik az okmányfotós kitöltés a{" "}
              <a href="/form" className="underline">kárfelvételi űrlapon</a>.
            </p>
          ) : (
            <form onSubmit={submit} className="flex flex-col gap-4">
              <Input label="Munkatársi kód" name="kod" type="password" value={kod} onChange={(e) => setKod(e.target.value)} error={error} required />
              <Button type="submit" loading={state === "busy"} disabled={!kod.trim()}>Beállítás</Button>
            </form>
          )}
        </Card>
      </div>
    </main>
  )
}
