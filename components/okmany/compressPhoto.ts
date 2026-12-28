// A fotó kicsinyítése a böngészőben: gyorsabb feltöltés mobilneten, és belefér a szerver kéréskorlátjába.
const MAX_SIDE = 2000
const QUALITY = 0.88

/** JPEG-gé alakít (iPhone-on a HEIC-et is a böngésző dekódolja). Ha nem megy, az eredeti fájlt adja vissza. */
export async function compressPhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext("2d")
    if (!ctx) return file
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY))
    canvas.width = 0 // iOS: a vászon memóriájának azonnali felszabadítása
    return blob ?? file
  } catch {
    return file
  } finally {
    URL.revokeObjectURL(url)
  }
}
