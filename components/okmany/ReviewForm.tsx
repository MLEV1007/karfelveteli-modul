"use client"

import { useState } from "react"
import Button from "@/components/ui/Button"
import DateField from "@/components/ui/DateField"
import Input from "@/components/ui/Input"
import { asText, sameValue, type FormValues, type Proposal } from "@/lib/okmany/merge"
import { FIELD_LABELS, type ScanField } from "@/lib/okmany/slots"

const DATE_FIELDS = new Set<ScanField>([
  "driverBirthDate",
  "driverLicenseValidUntil",
  "vehicleRegistrationDate",
  "vehicleInspectionValidUntil",
])

interface ReviewFormProps {
  proposals: Proposal[]
  /** A lefotózott okmányokról elvben kiolvasható mezők (a hiányzók felsorolásához) */
  scannedFields: ScanField[]
  form: FormValues
  onApply: (approved: Partial<Record<ScanField, string>>) => void
  onBack: () => void
  onCancel: () => void
}

/** Minden kiolvasott adat szerkeszthető; amit a kitöltő már beírt, azt csak külön választásra írjuk felül. */
export default function ReviewForm({ proposals, scannedFields, form, onApply, onBack, onCancel }: ReviewFormProps) {
  const [values, setValues] = useState<Partial<Record<ScanField, string>>>(() =>
    Object.fromEntries(proposals.map((p) => [p.field, p.value]))
  )
  const [keep, setKeep] = useState<Partial<Record<ScanField, boolean>>>(() =>
    Object.fromEntries(
      proposals.filter((p) => asText(form[p.field]) && !sameValue(asText(form[p.field]), p.value)).map((p) => [p.field, true])
    )
  )

  const missing = Array.from(new Set(scannedFields)).filter(
    (f) => f !== "vehicleYear" && !(f === "driverName" && proposals.some((p) => p.field === "ownerName")) && !proposals.some((p) => p.field === f)
  )
  const uncertain = proposals.filter((p) => p.confidence === "ellenorizendo" || p.warning).length

  const submit = () => {
    const approved: Partial<Record<ScanField, string>> = {}
    for (const p of proposals) {
      const value = values[p.field]?.trim()
      if (value && value !== "invalid" && !keep[p.field]) approved[p.field] = value
    }
    onApply(approved)
  }

  if (proposals.length === 0) {
    return (
      <>
        <p className="text-sm text-gray-700 dark:text-gray-300">Nem találtunk átvehető adatot a fotókon.</p>
        <Button onClick={onBack}>Vissza a fotózáshoz</Button>
      </>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-gray-700 dark:text-gray-300">
        Vesse össze az adatokat az okmányokkal, és javítsa, ami nem egyezik.{" "}
        {uncertain > 0 && <strong>{uncertain} adatot külön is megjelöltünk, ezeket nézze meg alaposan.</strong>}
      </p>

      {proposals.map((p) => {
        const flagged = p.confidence === "ellenorizendo" || !!p.warning
        const existing = asText(form[p.field])
        const conflict = p.field in keep
        const name = `okm-${p.field}`
        const set = (v: string) => setValues((prev) => ({ ...prev, [p.field]: v }))
        return (
          <div
            key={p.field}
            data-testid={`okmany-sor-${p.field}`}
            className={`rounded-lg p-3 border bg-white dark:bg-gray-900 flex flex-col gap-2 ${
              flagged ? "border-amber-400 border-l-4" : "border-gray-200 dark:border-gray-700"
            }`}
          >
            {DATE_FIELDS.has(p.field) ? (
              <DateField id={name} name={name} label={p.label} value={values[p.field] ?? ""} onChange={set} disabled={!!keep[p.field]} />
            ) : (
              <Input name={name} label={p.label} value={values[p.field] ?? ""} onChange={(e) => set(e.target.value)} disabled={!!keep[p.field]} />
            )}
            <p className="text-xs text-gray-600 dark:text-gray-400">
              Forrás: {p.sources.join(", ")}
              {flagged && (
                <strong className="text-amber-800 dark:text-amber-300">
                  {" · "}
                  {p.warning === "lejart"
                    ? "Lejárt dátum, kérjük, ellenőrizze"
                    : p.warning === "formatum"
                      ? "Szokatlan formátum, kérjük, ellenőrizze"
                      : "Kérjük, ellenőrizze"}
                </strong>
              )}
            </p>
            {p.alternatives.map((a) => (
              <p key={a.value} className="text-xs text-amber-800 dark:text-amber-300">
                Eltérő adat itt: {a.source}: „{a.value}”{" "}
                <button type="button" className="min-h-[44px] px-2 underline" onClick={() => set(a.value)} disabled={!!keep[p.field]}>
                  Ezt használom
                </button>
              </p>
            ))}
            {conflict && (
              <fieldset className="flex flex-col gap-1 text-sm text-gray-800 dark:text-gray-200">
                <legend className="font-medium">Ide már írt be adatot. Melyik maradjon?</legend>
                {[
                  { kept: true, text: `A beírt: ${existing}` },
                  { kept: false, text: "A fotóról kiolvasott" },
                ].map((o) => (
                  <label key={String(o.kept)} className="flex items-center gap-2 min-h-[44px]">
                    <input
                      type="radio"
                      name={`${name}-valasztas`}
                      checked={keep[p.field] === o.kept}
                      onChange={() => setKeep((prev) => ({ ...prev, [p.field]: o.kept }))}
                    />
                    {o.text}
                  </label>
                ))}
              </fieldset>
            )}
          </div>
        )
      })}

      {missing.length > 0 && (
        <p className="text-sm text-gray-700 dark:text-gray-300">
          Nem találtuk meg, kézzel kell kitölteni: {missing.map((f) => FIELD_LABELS[f].toLocaleLowerCase("hu")).join(", ")}.
        </p>
      )}

      <div className="flex flex-col gap-3 sm:flex-row">
        <Button onClick={submit}>Beírom az űrlapba</Button>
        <Button variant="secondary" onClick={onBack}>Vissza a fotózáshoz</Button>
      </div>
      <button type="button" className="min-h-[44px] text-sm underline text-gray-700 dark:text-gray-300" onClick={onCancel}>
        Elvetem, kézzel töltöm ki
      </button>
    </div>
  )
}
