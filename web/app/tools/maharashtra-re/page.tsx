import type { Metadata } from "next";
import Link from "next/link";
import MhSimulator from "@/components/MhSimulator";

export const metadata: Metadata = {
  title: "Maharashtra RE transition simulator: old and new open access rules",
  description: "What changed in Maharashtra's open access and banking rules on 21 December 2026, and a calculator that settles your load, rooftop and open access RE and battery under both the old and the new rules.",
  alternates: { canonical: "/tools/maharashtra-re" },
};

const NEW = "/regulations/merc/distribution-open-access-2026";
const OLD_2023 = "https://merc.gov.in/wp-content/uploads/2023/11/SOR-DOA-Regulations-Second-Amendment-2023.pdf";

const CHANGES: [string, string, string][] = [
  ["Who can buy green power", "Contract demand of 100 kW or more; connections in the same MSEDCL circle could be added up; captive consumers had no minimum.",
    "Unchanged, and open access RE capacity can be up to 1.5 times contract demand."],
  ["How banked power is counted", "Once a month, by the time-of-day periods of your tariff.",
    "Once a month by banking slots set by your total RE capacity: none up to 10 kW, 4 a day up to 100 kW, 8 a day up to 5 MW, 24 a day above. Up to 3 kW, once a year."],
  ["Using banked power at another time of day", "Only in the same period or a cheaper one. Midday solar sits in the cheap daytime period, so it could not cover the evening peak.",
    "Allowed into any slot, dearest first, but every unit moved pays a variable banking charge."],
  ["What banking costs", "The discom kept 8% of the energy banked.", "A fixed banking charge per kW a month plus the variable charge per unit moved. Amounts to be set by MERC."],
  ["Standby charge", "None.", "A fixed standby charge per kW of RE a month (above 10 kW), payable even if you do not bank."],
  ["Banked power not used by month end", "Lapsed with no payment (the generator could claim renewable energy certificates).", "The discom buys it at 12% of its average RE purchase price (full price up to 3 kW)."],
  ["Very large users", "No limit.", "At 5 MW and above, banked power can cover at most 30% of what you take from the discom in each hour."],
  ["New solar and wind plants (0.5-5 MW) on the distribution network", "No storage needed.",
    "Must add storage: 50% of capacity for 2 hours or 25% for 4 hours; double the hours for connections applied for after 31 March 2030."],
  ["Getting permission", "One open access application.", "An in-principle approval, then a transaction application on SLDC's online portal; if the discom does not respond in time, consent is assumed."],
];


const FAQ: [string, string][] = [
  ["Will my open access solar plant need to be bigger or smaller?",
    "Usually bigger, if your site also runs in the evening or at night. Under the old rules, solar beyond your daytime load mostly lapsed unpaid, so the best size was roughly what you could use during the day. Under the new rules midday surplus can cover evening and night consumption (for a variable banking charge), so a larger plant keeps paying off until there is no more evening or night shortfall to cover, or until you reach the limit of 1.5 times your contract demand. Three things pull the other way: the banking and standby charges MERC has yet to set, the storage a new 0.5-5 MW plant must now carry (which raises its tariff), and, at 5 MW and above, the 30% cap per hour. The calculator works out the cheapest size for your own numbers in step 3."],
  ["I already have open access. Does any of this apply to me?",
    "Your existing arrangement continues on the old terms until it ends. You may move to the new framework once, by choice, and you are moved to it if you add RE capacity."],
  ["How do I know my band?",
    "Add up all your RE: rooftop, open access and captive, in kW. Batteries do not count. That total sets your band: up to 3 kW, 3-10 kW, 10-100 kW, 100 kW-1 MW, 1-5 MW or 5 MW and above. The calculator shows your band and the full table."],
  ["Is it worth opting out of banking?",
    "Rarely. You still pay the fixed standby charge on your contracted RE capacity, and all your surplus then lapses at 12% of APPC-RE. Untick \u201copt for banking\u201d under all inputs to see the effect."],
  ["Does a battery help?",
    "A battery behind your meter stores your own midday surplus for the evening, so less needs banking, and it does not push you into a bigger band. Whether it pays depends on its monthly cost against the banking charges it avoids; try it in the calculator."],
  ["When will the banking and standby charges be known?",
    "MERC will set them in the next tariff order, or earlier in a separate order after public consultation (Reg. 21.9). Until then, try the low, medium and high levels in step 1 to see how sensitive your saving is."],
  ["Why is my saving so different from a consultant's figure?",
    "This page repeats one typical day for a month, leaves out demand charges, seasons and deviation charges, and uses the costs you enter. Treat it as a way to understand the rules and compare options, not as a bankable estimate."],
];

export default function Page() {
  return (
    <>
      <p className="eyebrow">Tool · Maharashtra</p>
      <h1>RE transition simulator</h1>
      <p className="lede">On 21 December 2026 Maharashtra replaced its open access rules. The biggest change is <b>banking</b>: what happens to the solar
        or wind power you make but cannot use at that moment. This page explains what changed and lets you see, on your own numbers, what it does to your bill.</p>

      <section className="sim-explain" aria-labelledby="why">
        <h2 id="why">Why banking decides the saving</h2>
        <div className="sim-steps">
          <div className="card"><b>1. RE does not follow your load</b><p>Solar peaks at midday; most factories also run in the evening, when tariffs are highest. At midday you make more than you use.</p></div>
          <div className="card"><b>2. The surplus goes to the grid</b><p>The discom holds it as a credit: that is banking. The rules decide when you can draw it back, and what the discom charges for holding it.</p></div>
          <div className="card"><b>3. The rules set its value</b><p>If midday surplus can cover the evening, it saves you the peak tariff. If it can&apos;t, it lapses and is worth little or nothing.</p></div>
        </div>
      </section>

      <section aria-labelledby="changed">
        <h2 id="changed">What changed on 21 December 2026</h2>
        <div className="sim-scroll card"><table className="sim-table sim-changes">
          <thead><tr><th /><th>Before: 2016 regulations, as amended in 2019 and 2023</th><th>Now: Distribution Open Access Regulations, 2026</th></tr></thead>
          <tbody>{CHANGES.map(([k, a, b]) => <tr key={k}><th>{k}</th><td>{a}</td><td>{b}</td></tr>)}</tbody>
        </table></div>
        <p className="small muted">Existing open access arrangements continue on the old terms until they end. A consumer may switch to the new framework once, by choice;
          adding RE capacity moves you to it. Sources: <Link href={NEW}>MERC (Distribution Open Access) Regulations, 2026</Link> (Regs. 3, 4, 21);{" "}
          <a href={OLD_2023} rel="noopener">MERC statement of reasons on the 2023 amendment</a> (8% banking charge, lapse, peak-to-off-peak rule).</p>
        <p className="small muted"><b>In one line:</b> the old rules were cheap but rigid (8% in kind, but midday solar could not reach the evening and the surplus was lost);
          the new rules are flexible but priced (power can move to the evening, but you pay standby and banking charges that MERC has yet to set).</p>
      </section>

      <MhSimulator />

      <section aria-labelledby="faq" style={{ marginTop: 32 }}>
        <h2 id="faq">Questions people ask</h2>
        {FAQ.map(([q, a]) => <details key={q} className="card sim-faq"><summary>{q}</summary><p>{a}</p></details>)}
      </section>

      <div className="card sim-about">
        <p><b>How the calculator works.</b> One typical day is repeated for the month. Each hour, rooftop solar is used first, then open access RE (after losses),
          then the battery. What is left over is banked and settled twice: under the old rules (your tariff&apos;s periods, 8% kept, cheaper periods only, unused
          power lapses unpaid) and under the new ones (your band&apos;s slots, same slot first, then other slots from the dearest, charges as you enter them).</p>
        <p className="small muted">Not modelled: demand charges and other fixed charges (assumed unchanged), monthly or seasonal variation, rooftop net-metering
          banking (rooftop surplus joins the same bank here), the storage new plants must carry, and deviation charges. Under the old rules the slots are the
          periods you enter for your tariff. This is an illustration, not legal or financial advice; for a review of your case, <Link href="/discuss">discuss your project</Link>.</p>
      </div>
    </>
  );
}
