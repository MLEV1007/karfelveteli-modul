import type { Metadata } from "next"
import PhonePage from "@/components/okmany/PhonePage"

export const metadata: Metadata = {
  title: "Okmányok fotózása",
  robots: { index: false, follow: false },
}

export default function OkmanyPage() {
  return <PhonePage />
}
