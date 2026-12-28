-- Lejáró, ideiglenes adatok (kérésszámlálók, okmányfotós munkamenetek) — az Upstash Redis kiváltása
CREATE TABLE "TempEntry" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "fields" JSONB NOT NULL DEFAULT '{}',
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "TempEntry_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "TempEntry_expiresAt_idx" ON "TempEntry"("expiresAt");

-- A Supabase nyilvános API-ján keresztül ne legyen elérhető (szabály nélkül mindent tilt)
ALTER TABLE "TempEntry" ENABLE ROW LEVEL SECURITY;
