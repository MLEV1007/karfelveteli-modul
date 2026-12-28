# Digitális Kárfelvételi Platform — BuildMySite

## Stack
Next.js 14 App Router | Tailwind CSS v4 | Prisma | PostgreSQL (Supabase) | Resend | @react-pdf/renderer | Zod | react-signature-canvas

## Kritikus szabályok
- MINDIG use context7 a Next.js, Prisma, Resend dokumentációhoz
- Soha ne használj express-rate-limit — helyette a saját, Postgres-alapú számláló (`lib/ratelimit.ts`, `lib/pgRateLimit.ts`); Upstash/Redis már nincs a projektben
- Az aláírás Supabase Storage-ba kerül PNG-ként, DB-ben csak URL tárolódik
- Szerver oldali kód: /lib/ mappában, soha ne kerüljön /components/ alá
- Minden API validáció Zod-dal történik, szerver oldalon
- Környezeti változók: .env.local (soha nem kerül Git-be)

## Adatbázis
Fő tábla: DamageReport (lásd Prisma schema); `TempEntry`: lejáró, ideiglenes adatok (kérésszámláló, okmányfotós munkamenet)
Supabase Storage bucket neve: signatures

## Email logika
- Két email megy ki minden beküldésnél: ügyfélnek + műhelynek
- PDF mellékletként csatolva mindkettőhöz
- Resend from cím: env.EMAIL_FROM

## Környezeti változók (szükségesek)
DATABASE_URL, RESEND_API_KEY, WORKSHOP_EMAIL, EMAIL_FROM,
NEXT_PUBLIC_APP_URL,
NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY,
SESSION_SECRET (munkalap token → session cookie csere aláírásához, 32+ byte random hex),
ADMIN_SESSION_SECRET (admin session aláírás, min. 32 byte), ADMIN_TOTP_ENC_KEY (64 hex, TOTP titkok titkosítása),
CLOUDFLARE_R2_* (fotók, R2)

## Biztonság: token-csere session cookie-ra
- A technikusi (munkalap) `technicianToken` SOHA nem ér el a böngészőben renderelt oldalig URL-ben: a `/api/munkalap/session` route validálja egyszer a DB-tokent, majd aláírt, HttpOnly session cookie-t állít be és tiszta URL-re (`/admin/munkalap/[id]`) redirektel
- A `/admin/munkalap/[id]` oldal és a hozzá tartozó API-k kizárólag a session cookie-t fogadják el — nincs `token` a body-ban vagy query paraméterben
- Lásd `lib/session.ts`
- Az ügyfél/műhely számára nincs publikus szerkesztési link: a szerkesztés kizárólag az admin felületen történik (`/admin/kitoltesek/[id]/szerkesztes`)

## Admin felület
- `/admin` alatt, egyetlen admin felhasználó: jelszó + TOTP 2FA (lásd `lib/adminSession.ts`, `middleware.ts`)
- Kárfelvétel szerkesztés, dokumentum-újragenerálás, és végleges törlés (`DELETE /api/admin/kitoltesek/[id]`, gépelt referenciaszám-megerősítéssel): az adatbázis sor, az audit-diffek és a fájlok (R2 fotók, Supabase Storage aláírások/PDF-ek) törlődnek
- Az admin törlés audit-bejegyzése (`REPORT_DELETE`) csak referenciaszámot, admin azonosítót és időpontot tartalmaz

## Okmányfotós kitöltés
- Kapcsoló: `OKMANY_ENABLED` (üres = ki, `munkatars`, `mindenki`); további változók a `.env.local.example`-ben. Élesben `mindenki` (a megrendelő döntése, 2026-12-28); a fotózás előtt kötelező elfogadni az AI használatát (kliensen és szerveren is ellenőrizve)
- `lib/okmany/`: munkamenet (Postgres `TempEntry` tábla, 15 perc, titkosítva), Gemini-hívás (`gemini.ts`, egyetlen csere-pont), ellenőrzés, összefésülés; `components/okmany/`, `app/okmany` (telefon), `app/api/okmany/*`
- Az okmányfotó SOHA nem mentődik (sem R2, sem Supabase, sem napló), és nem mehet a `/api/upload-url`-en át
- A kiolvasott adat nem kerül naplóba; a telefon nem kapja meg, csak a PC
- A fotózás nem számít okmánymásolatnak: a `consentToPhotocopy` mezőt nem módosíthatja
- Pontossági próba: `scripts/okmany-proba.ts`

## Projekthatárok (v1)
- NEM kell hiteles elektronikus aláírás (eIDAS)
- NEM kell fizetési integráció
- NEM kell valós idejű nyomkövetés/értesítés
- Az aláírás jogilag NEM minősül hiteles aláírásnak — belső nyilvántartáshoz elegendő

## Mappastruktúra
```
/app/
  page.tsx             – Főoldal (link a formhoz)
  layout.tsx           – Root layout
  globals.css          – Tailwind import
  /form/page.tsx       – Kárfelvételi űrlap (multi-step)
  /success/page.tsx    – Sikeres beküldés visszaigazolás
  /api/submit/route.ts – POST endpoint (validáció → DB → email)
/components/
  /FormSteps/          – Step1..Step5 komponensek
  /ui/                 – Button, Input, Label, Textarea, Checkbox
/lib/                  – Szerver oldali logika (prisma.ts, supabase.ts, stb.)
/emails/               – Resend email sablonok
/prisma/
  schema.prisma        – Adatbázis séma
```
