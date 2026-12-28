"use client"

import { useEffect, useRef, useState } from "react"
import Button from "@/components/ui/Button"
import { logClientEvent } from "@/lib/clientLog"
import { SLOT_INFO, type DocKind, type ScanSlot } from "@/lib/okmany/slots"
import { sendPhoto, type ApiFailure, type ScanRole } from "./api"
import { compressPhoto } from "./compressPhoto"

interface PhotoCaptureProps {
  role: ScanRole
  slots: ScanSlot[]
  done: ScanSlot[]
  /** Kamera közvetlen megnyitása (telefon) vagy csak fájlválasztás (PC) */
  camera: boolean
  onDone: (slot: ScanSlot) => void
  onFinish: () => void
  finishLabel: string
  onSessionLost: (failure: ApiFailure) => void
}

// Vázlatos minta: melyik oldal kell, és hol vannak rajta az adatok
function SampleSketch({ kind }: { kind: DocKind }) {
  const line = (x: number, y: number, w: number, strong = false) => (
    <rect key={`${x}-${y}`} x={x} y={y} width={w} height="6" rx="3" className={strong ? "fill-blue-500" : "fill-gray-300 dark:fill-gray-600"} />
  )
  const hasPortrait = kind === "szemelyi" || kind === "jogositvany"
  return (
    <svg viewBox="0 0 200 126" className="w-40 mx-auto" aria-hidden="true">
      <rect x="2" y="2" width="196" height="122" rx="10" className="fill-white stroke-gray-400 dark:fill-gray-800" strokeWidth="2" />
      {hasPortrait && <rect x="14" y="34" width="48" height="62" rx="4" className="fill-gray-200 dark:fill-gray-700" />}
      {kind === "forgalmi" && <line x1="100" y1="8" x2="100" y2="118" className="stroke-gray-300" strokeDasharray="4 4" />}
      {line(14, 14, 90)}
      {hasPortrait && [line(76, 38, 90, true), line(76, 54, 70, true), line(76, 70, 80, true), line(76, 86, 60)]}
      {kind === "lakcim" && [line(14, 38, 110), line(14, 58, 160, true), line(14, 74, 120, true)]}
      {kind === "forgalmi" && [
        line(14, 34, 70, true), line(14, 50, 60, true), line(14, 66, 74, true), line(14, 82, 50),
        line(112, 34, 70, true), line(112, 50, 56), line(112, 66, 70, true), line(112, 82, 60),
      ]}
    </svg>
  )
}

export default function PhotoCapture({ role, slots, done, camera, onDone, onFinish, finishLabel, onSessionLost }: PhotoCaptureProps) {
  const [skipped, setSkipped] = useState<ScanSlot[]>([])
  const [chosen, setChosen] = useState<ScanSlot | null>(null)
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null)
  const [busy, setBusy] = useState<"" | "prepare" | "send">("")
  const [failure, setFailure] = useState<ApiFailure | null>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  const next = slots.find((s) => !done.includes(s) && !skipped.includes(s)) ?? null
  const current = chosen ?? next

  // Az előnézet memóriája felszabadul, amint a fotóra már nincs szükség
  useEffect(() => {
    const url = photo?.url
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [photo])

  // Új okmánynál a képernyőolvasó a címre ugrik (az első megjelenéskor nem visszük el a fókuszt)
  const previousRef = useRef(current)
  useEffect(() => {
    if (previousRef.current !== current) headingRef.current?.focus()
    previousRef.current = current
  }, [current])

  const reset = () => {
    setPhoto(null)
    setFailure(null)
  }

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = "" // ugyanaz a fájl újra választható legyen
    if (!file) return
    setFailure(null)
    setBusy("prepare")
    const blob = await compressPhoto(file)
    setPhoto({ blob, url: URL.createObjectURL(blob) })
    setBusy("")
  }

  const send = async (slot: ScanSlot) => {
    if (!photo || busy) return
    setBusy("send")
    setFailure(null)
    const result = await sendPhoto(role, slot, photo.blob)
    setBusy("")
    if (result.ok) {
      setPhoto(null)
      setChosen(null)
      onDone(slot)
      return
    }
    logClientEvent("okmany_scan_error", { errorCode: result.code })
    if (result.code === "LEJART" || result.code === "SZUNETEL") onSessionLost(result)
    else setFailure(result)
  }

  const inputs = (
    <>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={pick} data-testid="okmany-kamera" />
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={pick} data-testid="okmany-fajl" />
    </>
  )

  if (!current) {
    return (
      <div className="flex flex-col gap-4">
        <h3 ref={headingRef} tabIndex={-1} className="text-base font-semibold text-gray-900 dark:text-gray-100 outline-none">
          {done.length > 0 ? "Minden kért fotó elkészült" : "Nem készült fotó"}
        </h3>
        <SlotList slots={slots} done={done} onRetake={(s) => { reset(); setChosen(s) }} />
        <Button fullWidth onClick={onFinish}>{finishLabel}</Button>
      </div>
    )
  }

  const info = SLOT_INFO[current]
  const retryable = failure && (failure.code === "HALOZAT" || failure.code === "SZOLGALTATAS" || failure.code === "TUL_SOK_KERES")

  return (
    <div className="flex flex-col gap-4">
      {inputs}
      <p className="text-xs text-gray-500 dark:text-gray-400">
        {slots.indexOf(current) + 1}. fotó, összesen {slots.length}
        {info.optional && " (nem kötelező)"}
      </p>
      <h3 ref={headingRef} tabIndex={-1} className="text-base font-semibold text-gray-900 dark:text-gray-100 outline-none">
        {info.label}
      </h3>
      <p className="text-sm text-gray-700 dark:text-gray-300">{info.hint}</p>

      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photo.url} alt={`Előnézet: ${info.label}`} className="w-full max-h-80 object-contain rounded-lg bg-gray-100 dark:bg-gray-800" />
      ) : (
        <SampleSketch kind={info.kind} />
      )}

      <div aria-live="polite">
        {busy === "send" && <p className="text-sm text-gray-700 dark:text-gray-300">Kiolvasás folyik, ez néhány másodperc…</p>}
        {failure && (
          <p role="alert" className="text-sm p-3 rounded-lg bg-amber-50 text-amber-900 border border-amber-300 dark:bg-amber-900/20 dark:text-amber-200 dark:border-amber-700">
            {failure.message}
            {failure.alternative && ` Inkább ennek látszik: ${SLOT_INFO[failure.alternative].label.toLocaleLowerCase("hu")}.`}
          </p>
        )}
      </div>

      {photo ? (
        <div className="flex flex-col gap-3">
          {!failure && !busy && <p className="text-sm font-medium text-gray-800 dark:text-gray-100">Jól olvashatók az adatok a képen?</p>}
          {(!failure || retryable) && (
            <Button fullWidth onClick={() => send(current)} loading={busy === "send"}>
              {failure ? "Újraküldöm" : "Igen, elküldöm"}
            </Button>
          )}
          {failure?.alternative && (
            <Button fullWidth onClick={() => { const alt = failure.alternative!; setChosen(alt); void send(alt) }} loading={busy === "send"}>
              Olvassa be annak
            </Button>
          )}
          <Button
            fullWidth
            variant={failure && !retryable && !failure.alternative ? "primary" : "secondary"}
            disabled={busy !== ""}
            onClick={() => { reset(); (camera ? cameraRef : fileRef).current?.click() }}
          >
            Új fotó
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {camera && (
            <Button fullWidth onClick={() => cameraRef.current?.click()} loading={busy === "prepare"}>
              Fotózás
            </Button>
          )}
          <Button fullWidth variant={camera ? "secondary" : "primary"} disabled={busy !== ""} onClick={() => fileRef.current?.click()}>
            {camera ? "Kép választása a telefonról" : "Kép kiválasztása"}
          </Button>
        </div>
      )}

      {busy === "" && (
        <button
          type="button"
          className="min-h-[44px] text-sm text-gray-700 dark:text-gray-300 underline"
          onClick={() => {
            reset()
            setChosen(null)
            if (!done.includes(current)) setSkipped((s) => [...s, current])
          }}
        >
          Ezt kihagyom
        </button>
      )}
      {done.length > 0 && <SlotList slots={slots.filter((s) => done.includes(s))} done={done} />}
    </div>
  )
}

function SlotList({ slots, done, onRetake }: { slots: ScanSlot[]; done: ScanSlot[]; onRetake?: (slot: ScanSlot) => void }) {
  return (
    <ul className="flex flex-col gap-1">
      {slots.map((s) => (
        <li key={s} className="flex items-center justify-between gap-3 min-h-[44px] text-sm text-gray-800 dark:text-gray-200">
          <span>
            <span aria-hidden="true" className={done.includes(s) ? "text-green-700 dark:text-green-400" : "text-gray-400"}>
              {done.includes(s) ? "✓ " : "– "}
            </span>
            {SLOT_INFO[s].label}
            <span className="text-gray-500 dark:text-gray-400">{done.includes(s) ? " (kész)" : " (kimaradt)"}</span>
          </span>
          {onRetake && (
            <button type="button" className="min-h-[44px] px-2 underline shrink-0" onClick={() => onRetake(s)}>
              {done.includes(s) ? "Új fotó" : "Pótlás"}
              <span className="sr-only">: {SLOT_INFO[s].label}</span>
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}
