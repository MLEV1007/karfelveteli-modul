import { test, expect, type Browser, type Page } from "@playwright/test"
import sharp from "sharp"
import { SCENARIO } from "./helpers/fakeGemini.cjs"

// A PC és a telefon két külön böngésző-környezet; a képolvasó hamis (helpers/fakeGemini.cjs).
test.describe.configure({ timeout: 120_000 })

const photo = async (width: number = SCENARIO.ok) => ({
  name: "okmany.png",
  mimeType: "image/png",
  buffer: await sharp({ create: { width, height: 800, channels: 3, background: "#ccd" } }).png().toBuffer(),
})

async function openPanel(page: Page, sameDriver = true) {
  await page.goto("/form")
  await page.getByRole("button", { name: "Kitöltés fotóval" }).click()
  await page.locator('input[name="okm-ownerType"][value="MAGANSZEMELY"]').check()
  await page.locator(`input[name="okm-sameDriver"][value="${sameDriver ? "igen" : "nem"}"]`).check()
}

async function openQr(page: Page): Promise<string> {
  // A QR-kód ugyanazt a linket tartalmazza, amit a szerver válaszából a kliens összerak
  const response = page.waitForResponse((r) => r.url().endsWith("/api/okmany/session") && r.request().method() === "POST")
  await page.getByLabel(/Elfogadom, hogy .*mesterséges intelligenciát \(AI\)/).check()
  await page.getByRole("button", { name: /QR-kód megjelenítése|Tovább a fotózáshoz/ }).click()
  const { token } = await (await response).json()
  return `/okmany#k=${token}`
}

async function phonePage(browser: Browser, baseURL: string | undefined, link: string) {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  await page.goto(link)
  return page
}

async function shoot(page: Page, width?: number) {
  await page.getByTestId("okmany-fajl").setInputFiles(await photo(width))
  await page.getByRole("button", { name: "Igen, elküldöm" }).click()
}

test.describe("Okmányfotós kitöltés", () => {
  test("PC + telefon: fotózás, ellenőrzés, átvétel, visszavonás", async ({ page, browser, baseURL, isMobile }) => {
    test.skip(isMobile, "PC-s folyamat")
    await openPanel(page)
    // Hozzájárulás nélkül nem indul
    await page.getByRole("button", { name: "QR-kód megjelenítése" }).click()
    await expect(page.getByRole("alert").filter({ hasText: "el kell fogadnia az AI használatát" })).toBeVisible()

    const link = await openQr(page)
    await expect(page.getByAltText(/QR-kód az okmányok/)).toBeVisible()

    const phone = await phonePage(browser, baseURL, link)
    await expect(phone.getByRole("heading", { name: "Fotózza le az okmányokat" })).toBeVisible()
    expect(phone.url()).not.toContain("#") // a titok eltűnt a címsorból
    await phone.getByRole("button", { name: "Kezdés" }).click()
    await expect(page.getByText("A telefon csatlakozott, várjuk az első fotót.")).toBeVisible()

    // Homályos kép → tanács, majd jó kép
    await shoot(phone, SCENARIO.blurry)
    await expect(phone.getByRole("alert").filter({ hasText: "Nem olvasható jól" })).toBeVisible()
    await shoot(phone)
    await expect(phone.getByRole("heading", { name: "Forgalmi engedély, másik oldal" })).toBeVisible()

    // Frissítés a telefonon: ott folytatja, ahol abbahagyta
    await phone.reload()
    await expect(phone.getByRole("heading", { name: "Forgalmi engedély, másik oldal" })).toBeVisible()
    await phone.getByRole("button", { name: "Ezt kihagyom" }).click()

    // A személyi helyett a jogosítványt fotózza → átveszi annak
    await shoot(phone, SCENARIO.licence)
    await phone.getByRole("button", { name: "Olvassa be annak" }).click()
    await expect(phone.getByRole("heading", { name: "Tulajdonos személyi igazolványa" })).toBeVisible()
    await shoot(phone)
    await expect(phone.getByRole("heading", { name: "Tulajdonos lakcímkártyája" })).toBeVisible()
    await shoot(phone, SCENARIO.addressBack)
    await expect(phone.getByRole("alert").filter({ hasText: "nem találtunk lakcímet" })).toBeVisible()
    await shoot(phone)
    await phone.getByRole("button", { name: "Kész", exact: true }).click()
    await expect(phone.getByRole("heading", { name: "Kész, folytassa a számítógépen" })).toBeVisible()

    // A PC-n közben begépelt adat nem íródik felül kérdés nélkül
    await page.locator("#ownerName").fill("Kézi Név")
    await page.getByRole("button", { name: "Ellenőrzés és átvétel (4 fotó)" }).click()
    await expect(page.locator("#okm-vehiclePlate")).toHaveValue("AABB-123")
    const owner = page.getByTestId("okmany-sor-ownerName")
    await expect(owner.getByLabel("A beírt: Kézi Név")).toBeChecked()
    await owner.getByLabel("A fotóról kiolvasott").check()
    await expect(page.getByTestId("okmany-sor-vehicleInspectionValidUntil")).toContainText("Lejárt dátum")
    await page.locator("#okm-vehicleColor").fill("Sötétkék")
    await page.getByRole("button", { name: "Beírom az űrlapba" }).click()

    await expect(page.locator("#ownerName")).toHaveValue("Minta János")
    await expect(page.locator("#ownerAddress")).toHaveValue("2890 Tata, Minta utca 1.")
    await expect(page.locator("#idOrTaxNumber")).toHaveValue("123456AB")
    await expect(page.locator("#driverLicenseNumber")).toHaveValue("AB123456")
    await expect(page.getByLabel("A vezető személye és a tulajdonos személye megegyezik.")).toBeChecked()

    // A telefon ezután már nem tud küldeni
    await phone.reload()
    await expect(phone.getByRole("heading", { name: "Olvassa be a QR-kódot" })).toBeVisible()

    // Tovább a 2. lépésre: a jármű adatai is bekerültek
    await page.locator("#customerEmail").fill("teszt@example.invalid")
    await page.locator("#customerPhone").fill("+36 30 123 4567")
    await page.getByRole("button", { name: "Tovább", exact: true }).click()
    await expect(page.locator("#vehicleVin")).toHaveValue("WVWZZZ1KZAW000001")
    await expect(page.locator("#vehicleColor")).toHaveValue("Sötétkék")
    await expect(page.locator("#vehicleEngineCapacity")).toHaveValue("1598")

    await page.getByRole("button", { name: "Vissza", exact: true }).click()
    await page.getByRole("button", { name: "Visszavonás" }).click()
    await expect(page.locator("#ownerName")).toHaveValue("Kézi Név")
    await expect(page.locator("#idOrTaxNumber")).toHaveValue("")
    await expect(page.locator("#customerEmail")).toHaveValue("teszt@example.invalid")
    await phone.context().close()
  })

  test("második telefon nem csatlakozhat", async ({ page, browser, baseURL, isMobile }) => {
    test.skip(isMobile, "PC-s folyamat")
    await openPanel(page)
    const link = await openQr(page)
    const first = await phonePage(browser, baseURL, link)
    await first.getByRole("button", { name: "Kezdés" }).click()
    await expect(first.getByRole("heading", { name: "Forgalmi engedély" })).toBeVisible()
    const second = await phonePage(browser, baseURL, link)
    await second.getByRole("button", { name: "Kezdés" }).click()
    await expect(second.getByText("már használja egy telefon")).toBeVisible()
    await first.context().close()
    await second.context().close()
  })

  test("telefon nélkül: feltöltés a gépről, más vezetett", async ({ page, isMobile }) => {
    test.skip(isMobile, "PC-s folyamat")
    await openPanel(page, false)
    await openQr(page)
    await page.getByRole("button", { name: /a gépről töltök fel/ }).click()
    await shoot(page)
    for (let i = 0; i < 4; i++) await page.getByRole("button", { name: "Ezt kihagyom" }).click()
    await expect(page.getByRole("heading", { name: "Vezető lakcímkártyája" })).toBeVisible()
    await shoot(page)
    await page.getByRole("button", { name: "Tovább az ellenőrzéshez" }).click()
    await page.getByRole("button", { name: "Beírom az űrlapba" }).click()
    await expect(page.locator("#driverAddress")).toHaveValue("2800 Tatabánya, Próba tér 2.")
    await expect(page.locator("#ownerName")).toHaveValue("Minta János")
  })

  test("telefonon kitöltve azonnal fotózhat, QR nélkül", async ({ page, isMobile }) => {
    test.skip(!isMobile, "telefonos folyamat")
    await openPanel(page)
    await openQr(page)
    await expect(page.getByRole("button", { name: "Fotózás", exact: true })).toBeVisible()
    await shoot(page)
    await expect(page.getByRole("heading", { name: "Forgalmi engedély, másik oldal" })).toBeVisible()
    await page.getByRole("button", { name: "Ellenőrzés és átvétel (1 fotó)" }).click()
    await expect(page.locator("#okm-vehicleVin")).toHaveValue("WVWZZZ1KZAW000001")
  })

  test("megszakadt net: a fotó megmarad és újraküldhető", async ({ page, isMobile }) => {
    test.skip(!isMobile, "telefonos folyamat")
    await openPanel(page)
    await openQr(page)
    await page.route("**/api/okmany/scan**", (r) => r.abort(), { times: 1 })
    await shoot(page)
    await expect(page.getByRole("alert").filter({ hasText: "A fotó megmaradt" })).toBeVisible()
    await page.getByRole("button", { name: "Újraküldöm" }).click()
    await expect(page.getByRole("heading", { name: "Forgalmi engedély, másik oldal" })).toBeVisible()
  })

  test("kikapcsolt funkciónál az űrlap a régi", async ({ page }) => {
    await page.route("**/api/okmany/session", (r) => r.fulfill({ json: { available: false } }))
    await page.goto("/form")
    await expect(page.locator("#ownerName")).toBeVisible()
    await expect(page.getByText("Automatikus kitöltés okmányfotó alapján")).toHaveCount(0)
  })
})
