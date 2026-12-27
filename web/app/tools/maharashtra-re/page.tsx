import type { Metadata } from "next";
import Link from "next/link";
import MhSimulator from "@/components/MhSimulator";

export const metadata: Metadata = {
  title: "Maharashtra RE transition simulator",
  description: "Enter your load, tariff, rooftop and open access solar or wind, and a battery; see the hourly dispatch, RE settlement and banking under MERC's Distribution Open Access Regulations, 2026.",
  alternates: { canonical: "/tools/maharashtra-re" },
};

export default function Page() {
  return (
    <>
      <p className="eyebrow">Tool · Maharashtra</p>
      <h1>RE transition simulator</h1>
      <p className="lede">See how rooftop solar, open access solar or wind and a battery would supply your load, and how the surplus is banked and settled
        under MERC&apos;s new open access rules. You enter everything; the page does the arithmetic.</p>
      <div className="card sim-about">
        <p><b>How it works.</b> One typical day is repeated for the month. Each hour, rooftop solar is used first, then open access RE
          (after losses), then the battery. Surplus goes to the bank and is settled per{" "}
          <Link href="/regulations/merc/distribution-open-access-2026">MERC (Distribution Open Access) Regulations, 2026</Link>: your banking band is set by
          contracted RE capacity (rooftop + open access + captive, storage excluded), surplus is set against the same slot first, then other slots from the
          dearest down, and the rest lapses at 12% of APPC-RE (APPC-RE up to 3 kW).</p>
        <p className="small muted">Not modelled: demand charges and other fixed charges (assumed unchanged), monthly or seasonal variation, rooftop net-metering
          banking (rooftop surplus joins the same bank here), the storage that new 0.5-5 MW plants must carry at the plant, and deviation charges.
          The standby and banking charges are not yet set by MERC. This is an illustration, not advice; for a review of your case,{" "}
          <Link href="/discuss">discuss your project</Link>.</p>
      </div>
      <MhSimulator />
    </>
  );
}
