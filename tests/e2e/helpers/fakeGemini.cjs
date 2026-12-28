// Hamis Gemini-szerver a tesztekhez: nem megy ki kép, és nem kerül pénzbe.
// A forgatókönyvet a kép SZÉLESSÉGE választja ki, így párhuzamos tesztek sem zavarják egymást.
/* eslint-disable @typescript-eslint/no-require-imports */
const http = require("node:http")

const SCENARIO = { ok: 1200, blurry: 1210, addressBack: 1220, licence: 1230, slow: 1240, broken: 1250, noCredit: 1260, injected: 1270 }

function jpegWidth(buf) {
  for (let i = 2; i < buf.length - 9; ) {
    if (buf[i] !== 0xff) return 0
    const marker = buf[i + 1]
    if (marker >= 0xc0 && marker <= 0xc3) return buf.readUInt16BE(i + 7)
    i += 2 + buf.readUInt16BE(i + 2)
  }
  return 0
}

const f = (ertek, biztossag = "magas") => ({ ertek, biztossag })
const DOCS = {
  forgalmi: {
    tipus: "forgalmi",
    mezok: {
      vehiclePlate: f("AABB123"), vehicleMake: f("VOLKSWAGEN"), vehicleModel: f("GOLF"), vehicleYear: f(null, "alacsony"),
      vehicleVin: f("WVWZZZ1KZAW000001"), vehicleRegistrationDate: f("2019-05-14"), vehicleInspectionValidUntil: f("2020-05-14"),
      vehicleEngineCapacity: f("1598"), vehiclePowerKw: f("85", "kozepes"), vehicleColor: f("FEKETE"),
      ownerName: f("MINTA JÁNOS"), ownerAddress: f("2890 Tata, Minta utca 1."),
    },
  },
  szemelyi: { tipus: "szemelyi", mezok: { ownerName: f("MINTA JÁNOS"), idOrTaxNumber: f("123456AB") } },
  lakcim: { tipus: "lakcim_cimes_oldal", mezok: { ownerAddress: f("2890 Tata, Minta utca 1."), driverAddress: f("2800 Tatabánya, Próba tér 2.") } },
  jogositvany: {
    tipus: "jogositvany",
    mezok: { driverName: f("MINTA JÁNOS"), driverBirthDate: f("1980-02-03"), driverLicenseNumber: f("AB123456"), driverLicenseValidUntil: f("2031-01-01") },
  },
}
const empty = (tipus, minoseg) => ({ tipus, minoseg, mezok: {} })

function createFakeGemini() {
  /** @type {any[]} */
  const calls = []
  const server = http.createServer((req, res) => {
    if (req.method !== "POST") return res.end("ok")
    const chunks = []
    req.on("data", (c) => chunks.push(c))
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString())
      const parts = body.contents[0].parts
      const prompt = parts.find((p) => p.text).text
      const width = jpegWidth(Buffer.from(parts.find((p) => p.inlineData).inlineData.data, "base64"))
      const model = /models\/([^:]+):/.exec(req.url)?.[1]
      calls.push({ model, width, body, key: req.headers["x-goog-api-key"] })
      const kind = /személyazonosító igazolvány/.test(prompt.split("\n")[0]) ? "szemelyi"
        : /lakcímkártya/.test(prompt.split("\n")[0]) ? "lakcim"
          : /vezetői engedély/.test(prompt.split("\n")[0]) ? "jogositvany" : "forgalmi"
      const send = (answer, status = 200) => {
        res.writeHead(status, { "Content-Type": "application/json" })
        res.end(JSON.stringify(status === 200
          ? { candidates: [{ content: { role: "model", parts: [{ text: typeof answer === "string" ? answer : JSON.stringify(answer) }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 2000, candidatesTokenCount: 300, thoughtsTokenCount: 100 } }
          : { error: { code: status, message: "teszt", status: "FAILED" } }))
      }
      const good = { ...DOCS[kind], minoseg: "jo" }
      switch (width) {
        case SCENARIO.blurry: return send(empty(DOCS[kind].tipus, "homalyos"))
        case SCENARIO.addressBack: return send(empty("lakcim_azonosito_oldal", "jo"))
        case SCENARIO.licence: return send({ ...DOCS.jogositvany, minoseg: "jo" })
        case SCENARIO.slow: return setTimeout(() => send(good), 1500)
        // Az elsődleges modell hibázik, a tartalék válaszol
        case SCENARIO.broken: return /lite/.test(model) ? send(null, 503) : send(good)
        case SCENARIO.noCredit: return send(null, 402)
        case SCENARIO.injected:
          return send({ ...good, mezok: { ...good.mezok, gdprConsent: f("true"), customerEmail: f("x@example.invalid"), ownerAddress: f("1 800203 1234") } })
        default: return send(good)
      }
    })
  })
  return { server, calls }
}

module.exports = { SCENARIO, createFakeGemini }

if (require.main === module) {
  createFakeGemini().server.listen(Number(process.argv[2] ?? 3101))
}
