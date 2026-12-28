// A beérkező fotó ellenőrzése és átalakítása, kizárólag memóriában. A kép sehová nem mentődik.
import sharp from "sharp"

export class ScanImageError extends Error {
  constructor(public code: "ROSSZ_KEP" | "KICSI_KEP") {
    super(code)
    this.name = "ScanImageError"
  }
}

const MAX_SIDE = 2000
const MIN_LONG_SIDE = 600

/** Valódi képformátum ellenőrzése, elforgatás, kicsinyítés; az EXIF (pl. GPS) adatok elvesznek. */
export async function prepareImage(input: Uint8Array): Promise<Buffer> {
  try {
    const image = sharp(input, { limitInputPixels: 50_000_000, failOn: "error" })
    const meta = await image.metadata()
    if (!["jpeg", "png", "webp", "heif"].includes(meta.format ?? "")) throw new ScanImageError("ROSSZ_KEP")
    if (Math.max(meta.width ?? 0, meta.height ?? 0) < MIN_LONG_SIDE) throw new ScanImageError("KICSI_KEP")
    return await image
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 88 })
      .toBuffer()
  } catch (error) {
    if (error instanceof ScanImageError) throw error
    throw new ScanImageError("ROSSZ_KEP")
  }
}
