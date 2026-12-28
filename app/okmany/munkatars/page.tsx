import type { Metadata } from "next"
import StaffDeviceForm from "@/components/okmany/StaffDeviceForm"

export const metadata: Metadata = {
  title: "Műhely eszközének beállítása",
  robots: { index: false, follow: false },
}

export default function MunkatarsPage() {
  return <StaffDeviceForm />
}
