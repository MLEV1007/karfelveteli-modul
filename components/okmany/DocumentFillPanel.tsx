"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Button from "@/components/ui/Button"
import Checkbox from "@/components/ui/Checkbox"
import RadioGroup from "@/components/ui/RadioGroup"
import { logClientEvent } from "@/lib/clientLog"
import { OWNER_TYPE_OPTIONS, type OwnerTypeValue } from "@/lib/ownerType"
import { buildFormPatch, buildProposals, buildUndoPatch, type FormValues, type SlotResults } from "@/lib/okmany/merge"
import { SLOT_INFO, slotsForPlan, type ScanField, type ScanPlan, type ScanSlot } from "@/lib/okmany/slots"
import { checkAvailable, closeSession, fetchStatus, startSession, type ApiFailure } from "./api"
import PhotoCapture from "./PhotoCapture"
import ReviewForm from "./ReviewForm"

type Phase = "card" | "setup" | "capture" | "review" | "applied"

interface Session {
  slots: ScanSlot[]
  expiresAt: number
  qr: string
  link: string
}

interface DocumentFillPanelProps {
  form: FormValues
  onApply: (patch: FormValues) => void
}

/** Okmányfotós kitöltés a PC-s űrlap 1. lépésének tetején. Ha a funkció ki van kapcsolva, nem jelenik meg. */
export default function DocumentFillPanel({ form, onApply }: DocumentFillPanelProps) {
  const [available, setAvailable] = useState(false)
  const [phase, setPhase] = useState<Phase>("card")
  const [ownerType, setOwnerType] = useState<OwnerTypeValue | "">("")
  const [sameDriver, setSameDriver] = useState<"" | "igen" | "nem">("")
  const [consent, setConsent] = useState(false)
  const [plan, setPlan] = useState<ScanPlan | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [expired, setExpired] = useState(false)
  const [claimed, setClaimed] = useState(false)
  const [results, setResults] = useState<SlotResults>({})
  const [touch, setTouch] = useState(false)
  const [direct, setDirect] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [undo, setUndo] = useState<{ before: FormValues; applied: FormValues; count: number } | null>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    let alive = true
    void checkAvailable().then((ok) => alive && setAvailable(ok))
    const isTouch = window.matchMedia?.("(pointer: coarse)").matches ?? false
    setTouch(isTouch)
    setDirect(isTouch)
    return () => {
      alive = false
    }
  }, [])

  // Az oldal elhagyásakor a szerveren sem marad adat
  const active = phase === "capture" || phase === "review"
  useEffect(() => {
    if (!active) return
    window.addEventListener("pagehide", closeSession)
    return () => window.removeEventListener("pagehide", closeSession)
  }, [active])

  const firstRender = useRef(true)
  useEffect(() => {
    if (firstRender.current) firstRender.current = false
    else titleRef.current?.focus()
  }, [phase])

  const refresh = useCallback(async () => {
    const status = await fetchStatus("pc")
    if (status.ok) {
      setClaimed(!!status.claimed)
      setResults((prev) => ({ ...prev, ...status.results }))
    } else if (status.code === "LEJART") setExpired(true)
  }, [])

  // Állapot-lekérdezés: 2, később 4 másodpercenként, háttérben lévő lapon szünetel
  const polling = phase === "capture" && !!session && !expired
  useEffect(() => {
    if (!polling) return
    const startedAt = Date.now()
    let timer: ReturnType<typeof setTimeout>
    let stopped = false
    const tick = async () => {
      if (!document.hidden) await refresh()
      if (!stopped) timer = setTimeout(tick, Date.now() - startedAt > 180_000 ? 4000 : 2000)
    }
    timer = setTimeout(tick, 1000)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [polling, refresh])

  if (!available && phase === "card") return null

  const doneSlots = plan ? slotsForPlan(plan).filter((s) => results[s]) : []

  const openSession = async (nextPlan: ScanPlan, done: ScanSlot[]) => {
    setBusy(true)
    setError(null)
    const started = await startSession(nextPlan, done)
    if (!started.ok) {
      setBusy(false)
      setError(started.code === "HALOZAT" ? "Nincs internetkapcsolat. Próbálja újra, vagy töltse ki kézzel." : started.message)
      return
    }
    const link = `${window.location.origin}/okmany#k=${started.token}`
    let qr = ""
    try {
      const QRCode = (await import("qrcode")).default
      qr = await QRCode.toDataURL(link, { width: 480, margin: 2, errorCorrectionLevel: "M" })
    } catch {
      // A link másolása és a gépről feltöltés QR-kód nélkül is működik
    }
    setSession({ slots: started.slots, expiresAt: started.expiresAt, qr, link })
    setClaimed(false)
    setExpired(false)
    setBusy(false)
    setPhase("capture")
    logClientEvent("okmany_start")
  }

  const begin = () => {
    if (!ownerType) return setError("Válassza ki, hogy magánszemély vagy cég a tulajdonos.")
    if (ownerType !== "CEG" && !sameDriver) return setError("Válassza ki, hogy a tulajdonos vezetett-e.")
    if (!consent) return setError("A fotós kitöltéshez el kell fogadnia az AI használatát. Enélkül kézzel töltheti ki az űrlapot.")
    const nextPlan: ScanPlan = { ownerType, driverSameAsOwner: ownerType !== "CEG" && sameDriver === "igen" }
    // Más válaszoknál a korábbi fotók másra vonatkozhatnak: tiszta lappal indul
    setResults({})
    setPlan(nextPlan)
    void openSession(nextPlan, [])
  }

  const leave = () => {
    closeSession()
    setSession(null)
    setResults({})
    setConsent(false)
    setError(null)
    setPhase("card")
  }

  const onSessionLost = (failure: ApiFailure) => {
    if (failure.code === "LEJART") setExpired(true)
    else setError(failure.message)
  }

  const apply = (approved: Partial<Record<ScanField, string>>) => {
    if (!plan) return
    const applied = buildFormPatch(approved, plan, form)
    const before = Object.fromEntries(Object.keys(applied).map((k) => [k, form[k]]))
    onApply(applied)
    closeSession()
    setUndo({ before, applied, count: Object.keys(approved).length })
    setSession(null)
    setResults({})
    setConsent(false)
    setPhase("applied")
    logClientEvent("okmany_apply")
  }

  const title = {
    card: "Automatikus kitöltés okmányfotó alapján",
    setup: "Mit kell lefotózni?",
    capture: direct ? "Okmányok fotózása" : "Fotózás telefonnal",
    review: "Ellenőrizze az adatokat",
    applied: "Az adatok bekerültek az űrlapba",
  }[phase]

  return (
    <section
      aria-labelledby="okmany-cim"
      className="mb-8 p-4 rounded-xl border-2 border-blue-200 bg-blue-50/50 dark:border-blue-800 dark:bg-blue-950/30 flex flex-col gap-4"
    >
      <h2 id="okmany-cim" ref={titleRef} tabIndex={-1} className="text-base font-semibold text-gray-900 dark:text-gray-100 outline-none">
        {title}
      </h2>

      {error && (
        <p role="alert" className="text-sm p-3 rounded-lg bg-red-50 text-red-800 border border-red-200 dark:bg-red-900/20 dark:text-red-200 dark:border-red-800">
          {error}
        </p>
      )}

      {phase === "card" && (
        <>
          <p className="text-sm text-gray-700 dark:text-gray-300">
            Fotózza le {touch ? "" : "telefonjával "}a forgalmi engedélyt és a szükséges igazolványokat, a rendszer pedig
            automatikusan kitölti az űrlap megfelelő mezőit. A kiolvasott adatokat átvétel előtt ellenőrizheti és
            módosíthatja. Az űrlap kézzel is kitölthető.
          </p>
          <Button
            onClick={() => {
              setOwnerType((form.ownerType as OwnerTypeValue | "") || "")
              setSameDriver(form.driverSameAsOwner ? "igen" : "")
              setPhase("setup")
            }}
          >
            Kitöltés fotóval
          </Button>
        </>
      )}

      {phase === "setup" && (
        <>
          <RadioGroup
            label="Ki az autó tulajdonosa?"
            name="okm-ownerType"
            required
            value={ownerType}
            onChange={(v) => setOwnerType(v as OwnerTypeValue)}
            options={[...OWNER_TYPE_OPTIONS]}
          />
          {ownerType !== "CEG" && (
            <RadioGroup
              label="A tulajdonos vezetett?"
              name="okm-sameDriver"
              required
              value={sameDriver}
              onChange={(v) => setSameDriver(v as "igen" | "nem")}
              options={[
                { value: "igen", label: "Igen, ő vezetett" },
                { value: "nem", label: "Nem, más vezetett" },
              ]}
            />
          )}
          <div className="rounded-lg bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 px-3 py-2">
            <Checkbox
              name="okm-consent"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              label="Elfogadom, hogy a gyorsabb és egyszerűbb ügyintézés érdekében a rendszer mesterséges intelligenciát (AI) alkalmaz, és hozzájárulok, hogy a lefotózott okmányok adatait a Google Gemini szolgáltatás kiolvassa. Más személy okmányát kizárólag az érintett hozzájárulásával fotózom le."
            />
            <div className="mt-3 pb-2 text-xs text-gray-600 dark:text-gray-400">
              <p className="font-semibold">Tudnivalók az adatkezelésről</p>
              <ul className="mt-1 list-disc pl-5 flex flex-col gap-1">
                <li>Az okmányokról készült képeket nem tároljuk.</li>
                <li>A Google a képeket és a kiolvasott adatokat a visszaélések kiszűrése érdekében legfeljebb 55 napig őrizheti meg.</li>
                <li>A fotózás önkéntes, az adatok kézzel is megadhatók.</li>
              </ul>
              <a href="https://www.m1szerviztata.hu/adatkezeles/" target="_blank" rel="noopener noreferrer" className="mt-2 inline-block underline text-blue-700 dark:text-blue-300">
                Adatkezelési tájékoztató
              </a>
            </div>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button onClick={begin} loading={busy}>
              {touch ? "Tovább a fotózáshoz" : "QR-kód megjelenítése"}
            </Button>
            <Button variant="secondary" onClick={leave} disabled={busy}>
              Kihagyom, kézzel töltöm ki
            </Button>
          </div>
        </>
      )}

      {phase === "capture" && session && plan && (
        <>
          {expired ? (
            <div className="flex flex-col gap-3">
              <p role="status" className="text-sm text-gray-700 dark:text-gray-300">
                Lejárt a fotózásra adott idő. {doneSlots.length > 0 && "A már kiolvasott adatok megmaradtak."}
              </p>
              <Button onClick={() => openSession(plan, doneSlots)} loading={busy}>
                {direct ? "Folytatom a fotózást" : "Új QR-kód"}
              </Button>
            </div>
          ) : direct ? (
            <PhotoCapture
              role="pc"
              camera={touch}
              slots={session.slots}
              done={doneSlots}
              onDone={(slot) => {
                setResults((prev) => ({ ...prev, [slot]: prev[slot] ?? {} }))
                void refresh()
              }}
              onFinish={() => void refresh().then(() => setPhase("review"))}
              finishLabel="Tovább az ellenőrzéshez"
              onSessionLost={onSessionLost}
            />
          ) : (
            <QrView session={session} claimed={claimed} done={doneSlots} onExpire={() => setExpired(true)} />
          )}

          <div className="flex flex-col gap-3">
            {doneSlots.length > 0 && (expired || !direct || doneSlots.length < session.slots.length) && (
              <Button variant={direct && !expired ? "secondary" : "primary"} onClick={() => void refresh().then(() => setPhase("review"))}>
                Ellenőrzés és átvétel ({doneSlots.length} fotó)
              </Button>
            )}
            {!expired && (
              <button type="button" className="min-h-[44px] text-sm underline text-gray-700 dark:text-gray-300" onClick={() => setDirect((d) => !d)}>
                {direct
                  ? touch
                    ? "Másik telefonnal fotózok, QR-kóddal"
                    : "Vissza a QR-kódhoz"
                  : touch
                    ? "Ezzel az eszközzel fotózok"
                    : "Nincs kéznél telefon, a gépről töltök fel képet"}
              </button>
            )}
            <button type="button" className="min-h-[44px] text-sm underline text-gray-700 dark:text-gray-300" onClick={leave}>
              Mégsem, kézzel töltöm ki
            </button>
          </div>
        </>
      )}

      {phase === "review" && plan && (
        <ReviewForm
          proposals={buildProposals(Object.fromEntries(doneSlots.map((s) => [s, results[s]])) as SlotResults, plan)}
          scannedFields={doneSlots.flatMap((s) => SLOT_INFO[s].fields)}
          form={form}
          onApply={apply}
          onBack={() => setPhase("capture")}
          onCancel={leave}
        />
      )}

      {phase === "applied" && undo && (
        <>
          <p role="status" className="text-sm text-gray-700 dark:text-gray-300">
            {undo.count} adatot írtunk be. A jármű adatait a 2. lépésben találja. Az e-mail-címet és a telefonszámot kézzel kell
            megadni.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button
              variant="secondary"
              onClick={() => {
                onApply(buildUndoPatch(undo.before, undo.applied, form))
                setUndo(null)
                setPhase("card")
              }}
            >
              Visszavonás
            </Button>
            {available && (
              <Button variant="secondary" onClick={() => setPhase("setup")}>
                További fotózás
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  )
}

function QrView({ session, claimed, done, onExpire }: { session: Session; claimed: boolean; done: ScanSlot[]; onExpire: () => void }) {
  const [now, setNow] = useState(() => Date.now())
  const [copied, setCopied] = useState<"" | "ok" | "hiba">("")
  const left = Math.max(0, Math.ceil((session.expiresAt - now) / 1000))
  const onExpireRef = useRef(onExpire)
  onExpireRef.current = onExpire

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now())
      if (Date.now() >= session.expiresAt) onExpireRef.current()
    }, 1000)
    return () => clearInterval(timer)
  }, [session.expiresAt])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(session.link)
      setCopied("ok")
    } catch {
      setCopied("hiba")
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {!claimed && (
        <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
          {session.qr && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={session.qr} alt="QR-kód az okmányok telefonos fotózásához" width={200} height={200} className="rounded-lg bg-white shrink-0" />
          )}
          <div className="flex flex-col gap-3 text-sm text-gray-700 dark:text-gray-300">
            <ol className="list-decimal pl-5 flex flex-col gap-1">
              <li>Nyissa meg a telefon kameráját.</li>
              <li>Irányítsa a QR-kódra, és koppintson a megjelenő linkre.</li>
              <li>Fotózza le az okmányokat, közben hagyja nyitva ezt az oldalt.</li>
            </ol>
            <Button variant="secondary" onClick={copy}>Link másolása</Button>
            <span aria-live="polite">
              {copied === "ok" && "A link a vágólapra került."}
              {copied === "hiba" && "A másolás nem sikerült, használja a QR-kódot."}
            </span>
          </div>
        </div>
      )}
      <p role="status" className="text-sm font-medium text-gray-900 dark:text-gray-100">
        {!claimed
          ? "Várakozás a telefonra…"
          : done.length === 0
            ? "A telefon csatlakozott, várjuk az első fotót."
            : `A telefon csatlakozott, ${done.length} fotó kiolvasva.`}
      </p>
      {claimed && (
        <ul className="text-sm text-gray-700 dark:text-gray-300 flex flex-col gap-1">
          {session.slots.map((s) => (
            <li key={s}>
              <span aria-hidden="true">{done.includes(s) ? "✓ " : "○ "}</span>
              {SLOT_INFO[s].label}
              {done.includes(s) ? " – kész" : SLOT_INFO[s].optional ? " – nem kötelező" : ""}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-gray-500 dark:text-gray-400">
        A link még {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} percig használható.
      </p>
    </div>
  )
}
