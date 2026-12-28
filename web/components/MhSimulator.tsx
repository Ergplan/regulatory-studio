"use client";
import { useEffect, useMemo, useState } from "react";
import { DEFAULTS, LOADS, SOLAR, WIND, OLD_BANKING_CHARGE, SCENARIOS, BAND_TABLE, oldSlots, simulate, sizeSweep, type Inputs, type Profile, type Result, type Settlement, type SlotDef } from "@/lib/mhSim";

const REG = "/regulations/merc/distribution-open-access-2026";
const KEY = "mh-re-sim-v1";
const inr = (n: number) => (n < 0 ? "−" : "") + "Rs " + Math.round(Math.abs(n)).toLocaleString("en-IN");
const lakh = (n: number) => (Math.abs(n) >= 1e5 ? `${n < 0 ? "−" : ""}Rs ${(Math.abs(n) / 1e5).toLocaleString("en-IN", { maximumFractionDigits: 2 })} lakh` : inr(n));
const num = (n: number) => Math.round(n).toLocaleString("en-IN");
const kwh = (n: number) => `${num(n)} kWh`;
const pct = (n: number) => `${n.toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`;
const COLORS = { rooftop: "#e3b341", oa: "#6ee58a", battery: "#82aaff", bank: "#d08bf0", discom: "#6b7890" };

type Setter = (f: (i: Inputs) => Inputs) => void;
type Rule = "old" | "new";

function Num({ label, value, onChange, unit, step = 1, min = 0, hint }: { label: string; value: number; onChange: (v: number) => void; unit?: string; step?: number; min?: number; hint?: string }) {
  return (
    <label className="sim-field">
      <span>{label}{hint && <em> {hint}</em>}</span>
      <span className="sim-input"><input type="number" inputMode="decimal" value={Number.isFinite(value) ? value : 0} step={step} min={min}
        onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))} />{unit && <i>{unit}</i>}</span>
    </label>
  );
}

function ProfileEditor({ title, profile, onChange, unit, presets }: { title: string; profile: Profile; onChange: (p: Profile) => void; unit: string; presets?: { label: string; apply: () => void }[] }) {
  return (
    <details className="sim-profile">
      <summary>{title} <span className="muted small">hour by hour, {unit}</span></summary>
      {presets && <div className="sim-presets">{presets.map((p) => <button type="button" className="chip" key={p.label} onClick={p.apply}>{p.label}</button>)}</div>}
      <div className="sim-hours">
        {profile.map((v, h) => (
          <label key={h}><span>{String(h).padStart(2, "0")}</span>
            <input type="number" inputMode="decimal" step="any" min={0} value={v} aria-label={`${title}, hour ${h}`}
              onChange={(e) => { const n = [...profile]; n[h] = e.target.value === "" ? 0 : Number(e.target.value); onChange(n); }} /></label>
        ))}
      </div>
    </details>
  );
}

function Toggle({ rule, set }: { rule: Rule; set: (r: Rule) => void }) {
  return <div className="sim-toggle" role="group" aria-label="Which rules to show">
    <button type="button" className={"chip" + (rule === "new" ? " active" : "")} aria-pressed={rule === "new"} onClick={() => set("new")}>New rules (2026)</button>
    <button type="button" className={"chip" + (rule === "old" ? " active" : "")} aria-pressed={rule === "old"} onClick={() => set("old")}>Old rules (until 20 Dec 2026)</button>
  </div>;
}

function Dispatch({ res, st }: { res: Result; st: Settlement }) {
  const H = res.hours;
  const parts = H.map((x, h) => {
    const rooftop = Math.min(x.load, x.rooftop);
    const oa = Math.min(x.load - rooftop, x.oa);
    return { rooftop, oa, battery: x.fromBattery, bank: st.fromBank[h], discom: st.discomH[h], toBattery: x.toBattery, surplus: x.surplus, load: x.load };
  });
  const top = Math.max(1, ...parts.map((p) => p.rooftop + p.oa + p.battery + p.bank + p.discom), ...parts.map((p) => p.load));
  const bottom = Math.max(...parts.map((p) => p.toBattery + p.surplus), 0);
  const W = 720, padL = 44, padR = 8, padT = 10, plotH = 220, negH = bottom > 0 ? Math.max(40, (plotH * bottom) / top) : 0, padB = 26;
  const Ht = padT + plotH + negH + padB, bw = (W - padL - padR) / 24, y0 = padT + plotH, k = plotH / top;
  const ticks = [0, top / 2, top].map((t) => Math.round(t));
  const order: [keyof typeof COLORS, string][] = [["rooftop", "Rooftop, used on site"], ["oa", "Open access RE, used in the same hour"], ["battery", "Battery discharge"], ["bank", "Banked energy set off"], ["discom", "Bought from the discom"]];
  return (
    <figure className="card chart sim-chart">
      <figcaption><b>A typical day under the {st.rule === "new" ? "new" : "old"} rules: where each hour&apos;s power comes from</b><span>kWh per hour · bars below the line are surplus</span></figcaption>
      <div className="sim-svg"><svg viewBox={`0 0 ${W} ${Ht}`} role="img" aria-label="Hourly supply stacked by source against the load; surplus to the battery and to the bank shown below the axis.">
        {ticks.map((t) => <g key={t}><line x1={padL} x2={W - padR} y1={y0 - t * k} y2={y0 - t * k} stroke="var(--line)" /><text x={padL - 6} y={y0 - t * k + 4} textAnchor="end" fontSize="11" fill="var(--mute)">{t}</text></g>)}
        {parts.map((p, h) => {
          let y = y0; const x = padL + h * bw + 2, w = bw - 4;
          const segs = order.map(([key]) => { const v = p[key as keyof typeof p] as number; const hgt = v * k; y -= hgt; return hgt > 0.3 ? <rect key={key} x={x} y={y} width={w} height={hgt} fill={COLORS[key]} rx={1.5}><title>{`${String(h).padStart(2, "0")}:00 ${key}: ${Math.round(v)} kWh`}</title></rect> : null; });
          const tb = p.toBattery * k, sp = p.surplus * k;
          return <g key={h}>{segs}
            {tb > 0.3 && <rect x={x} y={y0} width={w} height={tb} fill={COLORS.battery} opacity={0.55} rx={1.5}><title>{`${h}:00 to battery: ${Math.round(p.toBattery)} kWh`}</title></rect>}
            {sp > 0.3 && <rect x={x} y={y0 + tb} width={w} height={sp} fill={COLORS.bank} opacity={0.55} rx={1.5}><title>{`${h}:00 surplus to the bank: ${Math.round(p.surplus)} kWh`}</title></rect>}
            {h % 3 === 0 && <text x={x + w / 2} y={Ht - 8} textAnchor="middle" fontSize="11" fill="var(--mute)">{String(h).padStart(2, "0")}</text>}
          </g>;
        })}
        <polyline fill="none" stroke="var(--ink)" strokeWidth={2} points={parts.map((p, h) => `${padL + h * bw},${y0 - p.load * k} ${padL + (h + 1) * bw},${y0 - p.load * k}`).join(" ")} />
        <line x1={padL} x2={W - padR} y1={y0} y2={y0} stroke="var(--line-2)" />
      </svg></div>
      <ul className="sim-legend">
        <li><i style={{ background: "var(--ink)", height: 2 }} />Load</li>
        {order.map(([key, label]) => <li key={key}><i style={{ background: COLORS[key] }} />{label}</li>)}
        <li><i style={{ background: COLORS.battery, opacity: 0.55 }} />Surplus to battery</li>
        <li><i style={{ background: COLORS.bank, opacity: 0.55 }} />Surplus sent to the bank</li>
      </ul>
      <p className="chart-note">Physically the grid supplies every hour the green and yellow bars don&apos;t cover. The violet and grey bars are how that grid power is billed: as
        your own banked RE coming back, or as discom power at your tariff. Banked energy is credited across the whole month, so it is spread over the hours of each slot.</p>
      <details className="chart-data"><summary>Hour-by-hour table</summary><div className="sim-scroll"><table>
        <thead><tr><th>Hour</th><td>Load</td><td>Rooftop</td><td>OA RE</td><td>Battery</td><td>Bank</td><td>Discom</td><td>Surplus</td><td>Rs/kWh</td></tr></thead>
        <tbody>{H.map((x, h) => <tr key={h}><th>{String(h).padStart(2, "0")}-{String(h + 1).padStart(2, "0")}</th><td>{Math.round(x.load)}</td><td>{Math.round(parts[h].rooftop)}</td><td>{Math.round(parts[h].oa)}</td>
          <td>{Math.round(x.fromBattery - x.toBattery)}</td><td>{Math.round(st.fromBank[h])}</td><td>{Math.round(st.discomH[h])}</td><td>{Math.round(x.surplus)}</td><td>{x.rate.toFixed(2)}</td></tr>)}</tbody>
      </table></div></details>
    </figure>
  );
}

/** The plain-language story of the month, written from the numbers. */
function Story({ res, inp }: { res: Result; inp: Inputs }) {
  const { month: m, old: o, neu: n, band } = res;
  const surplusHours = res.hours.filter((x) => x.surplus > 0).map((x) => x.h);
  const span = surplusHours.length ? `${String(surplusHours[0]).padStart(2, "0")}:00 to ${String(surplusHours[surplusHours.length - 1] + 1).padStart(2, "0")}:00` : "";
  const reTotal = m.rooftopGen + m.oaDelivered;
  const diff = o.cost.after - n.cost.after;
  const chargesZero = inp.banking.fsc === 0 && inp.banking.fbc === 0 && inp.banking.vbc === 0;
  const oldBlocked = o.lapsed > 0 && o.cross < o.banked - o.kept - o.same;
  return (
    <div className="card sim-story">
      <p className="eyebrow">What happens to your power, in plain words</p>
      <ol>
        <li><b>Your site uses {kwh(m.load)} a month.</b> Your RE (rooftop {num(inp.rooftop.kw)} kW, open access {num(inp.oaSolar.kw + inp.oaWind.kw)} kW) delivers {kwh(reTotal)} to your meter.
          {" "}{kwh(m.reDirect)} of it is used the moment it is made{m.batteryIn > 0 ? `, ${kwh(m.batteryIn)} goes into your battery` : ""}.
          {m.surplus > 0 ? <> The remaining <b>{kwh(m.surplus)} is surplus</b>, mostly from {span}, when you make more than you use; it flows into the grid. What it is worth depends on the banking rules.</>
            : <> Nothing is left over, so banking does not matter for you: the old and new rules give the same bill (except any standby charge).</>}</li>
        {m.surplus > 0 && <>
          <li><b>Old rules (until 20 December 2026).</b> Surplus was banked by your tariff&apos;s time-of-day periods and settled once a month. The discom kept {pct(OLD_BANKING_CHARGE * 100)} ({kwh(o.kept)}) as its banking charge.
            {" "}Banked power could be used in the same period ({kwh(o.same)}) or in a <i>cheaper</i> one ({kwh(o.cross)}), never in a dearer one.
            {oldBlocked ? <> Solar surplus sits in the cheap daytime period, so it could not cover your evening peak: <b>{kwh(o.lapsed)} lapsed with no payment</b>.</> : o.lapsed > 0 ? <> {kwh(o.lapsed)} lapsed with no payment.</> : null}
            {" "}Bill: <b>{lakh(o.cost.after)}</b>.</li>
          <li><b>New rules.</b> Your contracted RE capacity of {num(res.contractedRe)} kW puts you in the <b>{band.label}</b> band: {band.note.charAt(0).toLowerCase() + band.note.slice(1)}
            {" "}{kwh(n.same)} is used in the same slot on other days, and <b>{kwh(n.cross)} moves to other slots</b>, dearest first, so midday solar can now cover the evening, for a variable banking charge of {inr(n.cost.vbc)}.
            {n.lapsed > 0 ? <> {kwh(n.lapsed)} is left over and the discom buys it at {n.cost.lapseRate.toFixed(2)} Rs/kWh ({inr(n.cost.lapseCredit)}).</> : " Nothing lapses."}
            {" "}Standby and banking charges: {inr(n.cost.fsc + n.cost.fbc + n.cost.vbc)}. Bill: <b>{lakh(n.cost.after)}</b>.</li>
        </>}
        <li><b>The difference: </b>{Math.abs(diff) < 1 ? "the two rule sets give the same bill." : diff > 0
          ? <>the new rules leave you <b className="good">{lakh(diff)} a month better off</b> than the old ones.</>
          : <>the new rules cost you <b className="bad">{lakh(-diff)} a month more</b> than the old ones.</>}
          {" "}Against buying everything from the discom ({lakh(res.before)}), you save {pct(o.cost.savingPct)} under the old rules and {pct(n.cost.savingPct)} under the new ones.</li>
        {chargesZero && n.cross > 0 && <li className="warn">You have left the new standby and banking charges at zero, and MERC has not set them yet. As a feel for the risk: every Rs 1/kWh of variable banking charge
          adds {inr(n.cross)} a month, and every Rs 50/kW/month of standby charge adds {inr(50 * res.contractedRe)}.</li>}
      </ol>
    </div>
  );
}

function SlotTable({ st }: { st: Settlement }) {
  const old = st.rule === "old";
  return (
    <div className="sim-scroll card"><table className="sim-table">
      <thead><tr><th>{old ? "Tariff period" : "Banking slot"}</th><th>Rs/kWh</th><th>Consumption</th><th>Surplus banked</th><th>Shortfall</th>{old && <th>Kept by discom (8%)</th>}<th>Same-slot set-off</th><th>From other slots</th><th>From the discom</th></tr></thead>
      <tbody>{st.slots.map((s) => <tr key={s.label}><th>{s.label}</th><td>{s.rate.toFixed(2)}</td><td>{num(s.consumption)}</td><td>{num(s.surplus)}</td>
        <td>{num(s.deficit)}</td>{old && <td>{num(s.kept)}</td>}<td>{num(s.same)}</td><td>{num(s.cross)}</td><td>{num(s.discom)}</td></tr>)}</tbody>
      <tfoot><tr><th>Total, kWh</th><td /><td>{num(st.slots.reduce((t, s) => t + s.consumption, 0))}</td><td>{num(st.banked)}</td><td>{num(st.slots.reduce((t, s) => t + s.deficit, 0))}</td>
        {old && <td>{num(st.kept)}</td>}<td>{num(st.same)}</td><td>{num(st.cross)}</td><td>{num(st.discom)}</td></tr></tfoot>
    </table>
    <p className="small muted" style={{ margin: "8px 0 4px" }}>Lapsed at month end: {kwh(st.lapsed)} {old ? "(no payment)" : `(paid at ${st.cost.lapseRate.toFixed(2)} Rs/kWh)`}.</p></div>
  );
}

const CHARGE_LEVELS: { key: string; label: string; fsc: number; fbc: number; vbc: number }[] = [
  { key: "zero", label: "None (best case)", fsc: 0, fbc: 0, vbc: 0 },
  { key: "low", label: "Low: Rs 25/kW standby, Rs 10/kW banking, Rs 0.50/kWh moved", fsc: 25, fbc: 10, vbc: 0.5 },
  { key: "mid", label: "Medium: Rs 50/kW, Rs 25/kW, Rs 1.00/kWh", fsc: 50, fbc: 25, vbc: 1 },
  { key: "high", label: "High: Rs 100/kW, Rs 50/kW, Rs 2.00/kWh", fsc: 100, fbc: 50, vbc: 2 },
];

/** Bills as stacked bars: what you pay for, under each set of rules. */
function BillBars({ res }: { res: Result }) {
  const rows = [
    { label: "All from the discom", parts: { discom: res.before, rooftop: 0, oa: 0, battery: 0, charges: 0 }, total: res.before, credit: 0 },
    ...([["Your RE, old rules", res.old], ["Your RE, new rules", res.neu]] as const).map(([label, st]) => ({
      label, total: st.cost.after, credit: st.cost.lapseCredit,
      parts: { discom: st.cost.grid, rooftop: st.cost.rooftop, oa: st.cost.oa, battery: st.cost.bess, charges: st.cost.fsc + st.cost.fbc + st.cost.vbc },
    })),
  ];
  const max = Math.max(...rows.map((r) => Object.values(r.parts).reduce((t, v) => t + v, 0)), 1);
  const seg: [keyof (typeof rows)[0]["parts"], string, string][] = [["discom", "Discom energy", COLORS.discom], ["rooftop", "Rooftop", COLORS.rooftop], ["oa", "Open access RE", COLORS.oa], ["battery", "Battery", COLORS.battery], ["charges", "Standby and banking charges", "#f5a65b"]];
  return (
    <figure className="card sim-fig">
      <figcaption><b>Your monthly bill, three ways</b><span>what each rupee pays for</span></figcaption>
      {rows.map((r) => (
        <div className="sim-bar-row" key={r.label}>
          <div className="sim-bar-label"><span>{r.label}</span><b>{lakh(r.total)}</b></div>
          <div className="sim-bar">{seg.map(([k, name, c]) => r.parts[k] > 0 && <i key={k} style={{ width: `${(100 * r.parts[k]) / max}%`, background: c }} title={`${name}: ${inr(r.parts[k])}`} />)}</div>
          {r.credit > 0 && <small className="muted">after a credit of {inr(r.credit)} for lapsed surplus</small>}
        </div>
      ))}
      <ul className="sim-legend">{seg.map(([k, name, c]) => <li key={k}><i style={{ background: c }} />{name}</li>)}</ul>
    </figure>
  );
}

/** What became of the surplus under each set of rules. */
function SurplusFlow({ res }: { res: Result }) {
  if (res.month.surplus <= 0) return null;
  const parts = (st: Settlement): [string, number, string][] => [
    ["Kept by the discom (8%)", st.kept, "#e07a7a"], ["Used in the same slot", st.same, COLORS.bank], ["Moved to another slot", st.cross, "#b9a3f5"], ["Lapsed", st.lapsed, "#3a4658"]];
  return (
    <figure className="card sim-fig">
      <figcaption><b>Where your {kwh(res.month.surplus)} of surplus ends up</b><span>energy you made but could not use at that moment</span></figcaption>
      {([["Old rules", res.old], ["New rules", res.neu]] as const).map(([label, st]) => (
        <div className="sim-bar-row" key={label}>
          <div className="sim-bar-label"><span>{label}</span><b>{pct((100 * (st.same + st.cross)) / res.month.surplus)} put to use</b></div>
          <div className="sim-bar">{parts(st).map(([name, v, c]) => v > 0.5 && <i key={name} style={{ width: `${(100 * v) / st.banked}%`, background: c }} title={`${name}: ${kwh(v)}`} />)}</div>
          <small className="muted">{parts(st).filter(([, v]) => v > 0.5).map(([name, v]) => `${name.toLowerCase()} ${kwh(v)}`).join(" · ")}</small>
        </div>
      ))}
      <ul className="sim-legend">{parts(res.neu).map(([name, , c]) => <li key={name}><i style={{ background: c }} />{name}</li>)}</ul>
    </figure>
  );
}

/** The day as 24 cells, cut into the old periods and the new slots, so the rule change is visible. */
function SlotRibbon({ res, inp }: { res: Result; inp: Inputs }) {
  const row = (defs: SlotDef[], title: string, rateOf: (d: SlotDef) => number) => (
    <div className="sim-ribbon-row">
      <span className="sim-ribbon-title">{title}</span>
      <div className="sim-ribbon">{defs.map((d) => {
        const sur = d.hours.reduce((t, h) => t + res.hours[h].surplus, 0), def = d.hours.reduce((t, h) => t + res.hours[h].deficit, 0);
        const cls = sur > def ? "sur" : def > 0 ? "def" : "even";
        return <div key={d.label + d.hours[0]} className={`sim-slot ${cls}`} style={{ flexGrow: d.hours.length }} title={`${d.label}: surplus ${Math.round(sur)} kWh, shortfall ${Math.round(def)} kWh a day`}>
          {defs.length <= 12 && <><b>{d.label}</b><small>Rs {rateOf(d).toFixed(2)}</small></>}</div>;
      })}</div>
    </div>
  );
  const rate = (d: SlotDef) => d.hours.reduce((t, h) => t + res.hours[h].rate, 0) / d.hours.length;
  return (
    <figure className="card sim-fig">
      <figcaption><b>How the day is cut up for banking</b><span>violet: you have surplus · grey: you need power</span></figcaption>
      {row(oldSlots(inp), "Old: your tariff periods", rate)}
      {row(res.band.slots, `New: ${res.band.slots.length === 1 ? "one slot" : `${res.band.slots.length} slots`} (${res.band.label})`, rate)}
      <div className="sim-hourscale">{[0, 6, 12, 18, 24].map((h) => <span key={h}>{String(h).padStart(2, "0")}:00</span>)}</div>
      <p className="small muted" style={{ marginTop: 10 }}>Surplus is first matched within its own box on other days of the month. Under the old rules it could then only move to a box with a
        <i> lower</i> rate, so midday solar (in the cheap daytime period) could not reach the dear evening. Under the new rules it can move to any box, dearest first, for a charge.</p>
    </figure>
  );
}

/** Should the open access solar plant be bigger or smaller now? Bill against size under both rule sets. */
function SizeAnswer({ inp }: { inp: Inputs }) {
  const sw = useMemo(() => sizeSweep(inp), [inp]);
  const { pts, bestOld, bestNew, room } = sw;
  const W = 720, H = 260, pl = 64, pr = 12, pt = 14, pb = 34;
  const xs = pts.map((p) => p.kw), ys = pts.flatMap((p) => [p.old, p.neu]);
  const x0 = 0, x1 = Math.max(...xs, 1), y0 = Math.min(...ys), y1 = Math.max(...ys), pad = (y1 - y0) * 0.08 || 1;
  const X = (v: number) => pl + ((v - x0) / (x1 - x0)) * (W - pl - pr);
  const Y = (v: number) => pt + (1 - (v - (y0 - pad)) / (y1 - y0 + 2 * pad)) * (H - pt - pb);
  const line = (k: "old" | "neu") => pts.map((p) => `${X(p.kw)},${Y(p[k])}`).join(" ");
  const cur = inp.oaSolar.kw;
  const change = bestNew.kw - bestOld.kw;
  const verdict = Math.abs(change) <= Math.max(50, 0.05 * Math.max(bestOld.kw, bestNew.kw)) ? "about the same" : change > 0 ? "bigger" : "smaller";
  const yt = [y0, (y0 + y1) / 2, y1];
  return (
    <figure className="card sim-fig sim-size">
      <figcaption><b>Should your open access solar be bigger or smaller now?</b><span>your monthly bill at every plant size, all else as you entered</span></figcaption>
      <p className="sim-verdict">For this site: <b className={verdict === "bigger" ? "good" : verdict === "smaller" ? "bad" : ""}>{verdict}</b>.
        {" "}The cheapest size was about <b>{num(bestOld.kw)} kW</b> under the old rules and is about <b>{num(bestNew.kw)} kW</b> under the new ones
        {bestNew.kw >= room - 1 ? " (the most the rules allow you: 1.5 times contract demand, less any wind)" : ""}. You entered {num(cur)} kW.</p>
      <div className="sim-svg"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Monthly bill against open access solar size. Cheapest size: ${Math.round(bestOld.kw)} kW under the old rules, ${Math.round(bestNew.kw)} kW under the new rules.`}>
        {yt.map((v) => <g key={v}><line x1={pl} x2={W - pr} y1={Y(v)} y2={Y(v)} stroke="var(--line)" /><text x={pl - 6} y={Y(v) + 4} textAnchor="end" fontSize="11" fill="var(--mute)">{(v / 1e5).toFixed(1)} L</text></g>)}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => <text key={f} x={X(x1 * f)} y={H - 12} textAnchor={f === 0 ? "start" : f === 1 ? "end" : "middle"} fontSize="11" fill="var(--mute)">{num(x1 * f)} kW</text>)}
        <line x1={X(cur)} x2={X(cur)} y1={pt} y2={H - pb} stroke="var(--line-2)" strokeDasharray="4 4" /><text x={X(cur) + 4} y={pt + 10} fontSize="11" fill="var(--mute)">yours</text>
        <polyline points={line("old")} fill="none" stroke="#9aa7bb" strokeWidth={2} strokeDasharray="6 4" />
        <polyline points={line("neu")} fill="none" stroke={COLORS.oa} strokeWidth={2.5} />
        <circle cx={X(bestOld.kw)} cy={Y(bestOld.old)} r={6} fill="#9aa7bb" stroke="var(--solid)" strokeWidth={2}><title>{`Old rules: cheapest at ${num(bestOld.kw)} kW, ${inr(bestOld.old)} a month`}</title></circle>
        <circle cx={X(bestNew.kw)} cy={Y(bestNew.neu)} r={6} fill={COLORS.oa} stroke="var(--solid)" strokeWidth={2}><title>{`New rules: cheapest at ${num(bestNew.kw)} kW, ${inr(bestNew.neu)} a month`}</title></circle>
      </svg></div>
      <ul className="sim-legend"><li><i style={{ background: "#9aa7bb" }} />Old rules (dashed)</li><li><i style={{ background: COLORS.oa }} />New rules</li><li>Dots: cheapest size</li></ul>
      <div className="sim-why-block">
        <p><b>Why it moves.</b> Under the old rules, solar beyond your daytime load mostly lapsed unpaid, because midday surplus could not reach the dearer evening; past a point every extra kW
          cost you money. Under the new rules that surplus can cover evening and night consumption, so a bigger plant keeps paying off as long as its delivered cost plus the variable banking charge
          stays below your tariff in those hours. It stops paying once there is no more shortfall left to cover: then the extra power lapses at 12% of APPC-RE.</p>
        <p><b>What pulls it back down.</b> Higher banking or standby charges (try the charge levels in step 1); a lower evening tariff; a battery that already covers the evening; and, for a
          new 0.5-5 MW plant, the storage it must now carry, which raises the plant&apos;s tariff. That storage cost is not built in: raise &quot;tariff at the plant&quot; under all inputs to test it.
          Above 5 MW of total RE, banked power can cover at most 30% of your discom drawal in each hour, which also caps the benefit.</p>
      </div>
      <details className="chart-data"><summary>The numbers</summary><div className="sim-scroll"><table>
        <thead><tr><th>Solar kW</th><td>Old rules</td><td>New rules</td><td>Lapsed, old</td><td>Lapsed, new</td><td>Band (new)</td></tr></thead>
        <tbody>{pts.filter((_, k) => k % 4 === 0 || pts[k] === bestOld || pts[k] === bestNew).map((p) => <tr key={p.kw}><th>{num(p.kw)}</th><td>{inr(p.old)}</td><td>{inr(p.neu)}</td><td>{kwh(p.oldLapsed)}</td><td>{kwh(p.neuLapsed)}</td><td>{p.band}</td></tr>)}</tbody>
      </table></div></details>
    </figure>
  );
}

function BandTable({ current }: { current: string }) {
  return (
    <div className="sim-scroll card"><table className="sim-table sim-changes">
      <thead><tr><th>Your total RE (rooftop + open access + captive)</th><th>Settled</th><th>Banking slots</th><th>Standby and banking charges</th><th>Unused surplus bought at</th></tr></thead>
      <tbody>{BAND_TABLE.map((b) => <tr key={b.key} className={b.key === current ? "sim-here" : ""}><th>{b.size}{b.key === current && <span className="tag">you</span>}</th><td>{b.settle}</td><td>{b.slots}</td><td>{b.charges}</td><td>{b.lapse}</td></tr>)}</tbody>
    </table></div>
  );
}

export default function MhSimulator() {
  const [inp, setInp] = useState<Inputs>(DEFAULTS);
  const [peak, setPeak] = useState(700);
  const [rule, setRule] = useState<Rule>("new");
  const [shape, setShape] = useState<string>("two");
  const [scenario, setScenario] = useState<string>("factory");
  useEffect(() => { try { const s = localStorage.getItem(KEY); if (s) setInp({ ...DEFAULTS, ...JSON.parse(s) }); } catch { /* storage unavailable */ } }, []);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(inp)); } catch { /* storage unavailable */ } }, [inp]);
  const set: Setter = (f) => setInp((i) => f(i));
  const res = useMemo(() => simulate(inp), [inp]);
  const { band, month: m, old: o, neu: n } = res;
  const st = rule === "new" ? n : o;
  const level = CHARGE_LEVELS.find((c) => c.fsc === inp.banking.fsc && c.fbc === inp.banking.fbc && c.vbc === inp.banking.vbc)?.key ?? "custom";
  const fy = (y: number) => `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
  const src = (key: "oaSolar" | "oaWind", label: string, preset: Profile) => (
    <fieldset className="card sim-card">
      <legend>{label}</legend>
      <p className="sim-why">Power from a {label.includes("wind") ? "wind" : "solar"} plant elsewhere, wheeled to you over the discom&apos;s network. You pay the plant&apos;s tariff plus open access charges, and lose some energy on the way.</p>
      <div className="sim-row">
        <Num label="Capacity" unit="kW" value={inp[key].kw} onChange={(v) => set((i) => ({ ...i, [key]: { ...i[key], kw: v } }))} />
        <Num label="Tariff at the plant" unit="Rs/kWh" step={0.01} value={inp[key].ppa} onChange={(v) => set((i) => ({ ...i, [key]: { ...i[key], ppa: v } }))} />
        <Num label="Open access charges" hint="transmission, wheeling, surcharges" unit="Rs/kWh" step={0.01} value={inp[key].charges} onChange={(v) => set((i) => ({ ...i, [key]: { ...i[key], charges: v } }))} />
        <Num label="Losses to your meter" unit="%" step={0.1} value={inp[key].loss} onChange={(v) => set((i) => ({ ...i, [key]: { ...i[key], loss: v } }))} />
      </div>
      <ProfileEditor title="Generation profile" unit="fraction of capacity (0-1)" profile={inp[key].profile}
        onChange={(p) => set((i) => ({ ...i, [key]: { ...i[key], profile: p } }))} presets={[{ label: "Typical shape", apply: () => set((i) => ({ ...i, [key]: { ...i[key], profile: preset } })) }]} />
      <p className="muted small">Capacity utilisation from this profile: {pct((100 * inp[key].profile.reduce((t, v) => t + v, 0)) / 24)}</p>
    </fieldset>
  );

  return (
    <div className="sim">
      <noscript><p className="card warn">The calculator needs JavaScript to recalculate. Below are the results for the example inputs.</p></noscript>
      <h2 id="try">Step 1 · Describe your site</h2>
      <p className="muted">Start from an example close to yours, then change the six numbers below. Everything else has sensible example values you can open and edit.
        Nothing you type leaves this browser.</p>
      <div className="sim-scenarios">{SCENARIOS.map((sc) => (
        <button type="button" key={sc.key} className={"card sim-scenario" + (scenario === sc.key ? " active" : "")} aria-pressed={scenario === sc.key}
          onClick={() => { setScenario(sc.key); setPeak(sc.peak); setShape(sc.shape); setInp(sc.make()); }}>
          <b>{sc.label}</b><span>{sc.blurb}</span></button>))}
      </div>

      <fieldset className="card sim-card sim-quick">
        <legend>Quick setup</legend>
        <div className="sim-row">
          <label className="sim-field"><span>When you run</span><span className="sim-input"><select value={shape} onChange={(e) => { const k = e.target.value; setShape(k); setScenario(""); set((i) => ({ ...i, load: LOADS[k].profile(peak) })); }}>
            {Object.entries(LOADS).map(([k, l]) => <option key={k} value={k}>{l.label}</option>)}</select></span></label>
          <Num label="Load while running" unit="kW" value={peak} onChange={(v) => { setPeak(v); setScenario(""); set((i) => ({ ...i, load: LOADS[shape].profile(v) })); }} />
          <Num label="Discom energy charge" hint="before time-of-day changes" unit="Rs/kWh" step={0.01} value={inp.baseRate} onChange={(v) => { setScenario(""); set((i) => ({ ...i, baseRate: v })); }} />
          <Num label="Rooftop solar" unit="kW" value={inp.rooftop.kw} onChange={(v) => { setScenario(""); set((i) => ({ ...i, rooftop: { ...i.rooftop, kw: v } })); }} />
          <Num label="Open access solar" unit="kW" value={inp.oaSolar.kw} onChange={(v) => { setScenario(""); set((i) => ({ ...i, oaSolar: { ...i.oaSolar, kw: v } })); }} />
          <Num label="Open access wind" unit="kW" value={inp.oaWind.kw} onChange={(v) => { setScenario(""); set((i) => ({ ...i, oaWind: { ...i.oaWind, kw: v } })); }} />
          <Num label="Battery" hint="behind your meter" unit="kWh" value={inp.bess.kwh} onChange={(v) => { setScenario(""); set((i) => ({ ...i, bess: { ...i.bess, kwh: v, kw: i.bess.kw > 0 ? i.bess.kw : Math.round(v / 2) } })); }} />
          <label className="sim-field"><span>New banking charges to assume <em>not yet set by MERC</em></span><span className="sim-input"><select value={level} onChange={(e) => {
            const c = CHARGE_LEVELS.find((x) => x.key === e.target.value); if (c) set((i) => ({ ...i, banking: { ...i.banking, fsc: c.fsc, fbc: c.fbc, vbc: c.vbc } })); }}>
            {CHARGE_LEVELS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}{level === "custom" && <option value="custom">Your own values (below)</option>}</select></span></label>
        </div>
        <p className="muted small">That is a monthly consumption of {kwh(m.load)}, with {num(res.contractedRe)} kW of RE in total, which puts you in the <b>{band.label}</b> band under the new rules.</p>
      </fieldset>

      <details className="sim-more">
        <summary>All inputs: tariff periods, hourly profiles, open access costs, battery and charges</summary>
      <div className="sim-grid">
        <fieldset className="card sim-card">
          <legend>Your site and tariff</legend>
          <p className="sim-why">Your hourly load and your discom tariff. The time-of-day periods matter twice: they set your bill, and under the old rules they were also the banking periods.</p>
          <div className="sim-row">
            <label className="sim-field"><span>Year</span><span className="sim-input"><select value={inp.fy} onChange={(e) => set((i) => ({ ...i, fy: Number(e.target.value) }))}>
              {[2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033, 2034, 2035, 2036].map((y) => <option key={y} value={y}>FY {fy(y)}</option>)}</select></span></label>
            <Num label="Days in the month" value={inp.days} onChange={(v) => set((i) => ({ ...i, days: Math.max(1, Math.min(31, v)) }))} />
            <Num label="Contract demand" unit="kVA" value={inp.contractDemandKva} onChange={(v) => set((i) => ({ ...i, contractDemandKva: v }))} />
            <Num label="Discom energy charge" unit="Rs/kWh" step={0.01} value={inp.baseRate} onChange={(v) => set((i) => ({ ...i, baseRate: v }))} />
          </div>
          <p className="sim-sub">Time-of-day adjustments to the energy charge (Rs/kWh, negative for a rebate). Enter your tariff&apos;s periods.</p>
          <div className="sim-tod">{inp.tod.map((b, idx) => (
            <div key={idx} className="sim-tod-row">
              <Num label="From" unit="h" value={b.from} onChange={(v) => set((i) => ({ ...i, tod: i.tod.map((x, j) => (j === idx ? { ...x, from: v } : x)) }))} />
              <Num label="To" unit="h" value={b.to} onChange={(v) => set((i) => ({ ...i, tod: i.tod.map((x, j) => (j === idx ? { ...x, to: v } : x)) }))} />
              <Num label="Adjustment" unit="Rs/kWh" step={0.01} min={-100} value={b.adj} onChange={(v) => set((i) => ({ ...i, tod: i.tod.map((x, j) => (j === idx ? { ...x, adj: v } : x)) }))} />
              <button type="button" className="chip" aria-label="Remove this period" onClick={() => set((i) => ({ ...i, tod: i.tod.filter((_, j) => j !== idx) }))}>×</button>
            </div>))}
            <button type="button" className="chip" onClick={() => set((i) => ({ ...i, tod: [...i.tod, { from: 0, to: 0, adj: 0 }] }))}>Add a period</button>
          </div>
          <ProfileEditor title="Load profile" unit="kW" profile={inp.load} onChange={(p) => set((i) => ({ ...i, load: p }))}
            presets={Object.values(LOADS).map((l) => ({ label: l.label, apply: () => set((i) => ({ ...i, load: l.profile(peak) })) }))} />
          <div className="sim-row"><Num label="Peak load for the presets" unit="kW" value={peak} onChange={setPeak} /></div>
          <p className="muted small">Monthly consumption: {kwh(m.load)}</p>
        </fieldset>

        <fieldset className="card sim-card">
          <legend>Rooftop solar (on site)</legend>
          <p className="sim-why">Panels on your own roof. Used first, in the hour they generate. Their capacity also counts towards your banking band under the new rules.</p>
          <div className="sim-row">
            <Num label="Capacity" unit="kW" value={inp.rooftop.kw} onChange={(v) => set((i) => ({ ...i, rooftop: { ...i.rooftop, kw: v } }))} />
            <Num label="Cost of generation" unit="Rs/kWh" step={0.01} value={inp.rooftop.cost} onChange={(v) => set((i) => ({ ...i, rooftop: { ...i.rooftop, cost: v } }))} />
          </div>
          <ProfileEditor title="Generation profile" unit="fraction of capacity (0-1)" profile={inp.rooftop.profile} onChange={(p) => set((i) => ({ ...i, rooftop: { ...i.rooftop, profile: p } }))}
            presets={[{ label: "Typical shape", apply: () => set((i) => ({ ...i, rooftop: { ...i.rooftop, profile: SOLAR } })) }]} />
        </fieldset>

        {src("oaSolar", "Open access solar", SOLAR)}
        {src("oaWind", "Open access wind", WIND)}

        <fieldset className="card sim-card">
          <legend>Battery behind your meter</legend>
          <p className="sim-why">Stores your own daytime surplus and gives it back in your dearest hours, so less needs banking. It does not count towards your banking band.</p>
          <div className="sim-row">
            <Num label="Energy" unit="kWh" value={inp.bess.kwh} onChange={(v) => set((i) => ({ ...i, bess: { ...i.bess, kwh: v } }))} />
            <Num label="Power" unit="kW" value={inp.bess.kw} onChange={(v) => set((i) => ({ ...i, bess: { ...i.bess, kw: v } }))} />
            <Num label="Round-trip efficiency" unit="%" value={inp.bess.eff} onChange={(v) => set((i) => ({ ...i, bess: { ...i.bess, eff: v } }))} />
            <Num label="Monthly cost" hint="EMI or lease" unit="Rs" value={inp.bess.monthlyCost} onChange={(v) => set((i) => ({ ...i, bess: { ...i.bess, monthlyCost: v } }))} />
          </div>
        </fieldset>

        <fieldset className="card sim-card">
          <legend>New banking charges</legend>
          <p className="sim-why">These replace the old 8% in kind. MERC will set them in the next tariff order (Reg. 21.9); until then, try a few values to see how sensitive your saving is.</p>
          <label className="sim-check"><input type="checkbox" checked={inp.banking.opt} onChange={(e) => set((i) => ({ ...i, banking: { ...i.banking, opt: e.target.checked } }))} /> <span>Opt for banking under the new rules</span></label>
          <label className="sim-check"><input type="checkbox" checked={inp.mayNotify} onChange={(e) => set((i) => ({ ...i, mayNotify: e.target.checked }))} /> <span>Also apply the slot changes MERC <em>may</em> notify (2030 and 2035)</span></label>
          <div className="sim-row">
            <Num label="Fixed standby charge" hint="on all contracted RE" unit="Rs/kW/month" step={0.01} value={inp.banking.fsc} onChange={(v) => set((i) => ({ ...i, banking: { ...i.banking, fsc: v } }))} />
            <Num label="Fixed banking charge" hint="if you bank" unit="Rs/kW/month" step={0.01} value={inp.banking.fbc} onChange={(v) => set((i) => ({ ...i, banking: { ...i.banking, fbc: v } }))} />
            <Num label="Variable banking charge" hint="per unit moved between slots" unit="Rs/kWh" step={0.01} value={inp.banking.vbc} onChange={(v) => set((i) => ({ ...i, banking: { ...i.banking, vbc: v } }))} />
            <Num label="APPC-RE" hint="discom's average RE purchase price" unit="Rs/kWh" step={0.01} value={inp.banking.appcRe} onChange={(v) => set((i) => ({ ...i, banking: { ...i.banking, appcRe: v } }))} />
          </div>
        </fieldset>
      </div>
      </details>

      <h2 id="results">Step 2 · Your month, old rules against new</h2>
      <div className="sim-kpis">
        <div className="card"><span>All power from the discom</span><b>{lakh(res.before)}</b><small>the starting point</small></div>
        <div className="card"><span>With your RE, old rules</span><b>{lakh(o.cost.after)}</b><small>saves {pct(o.cost.savingPct)} · RE share {pct(o.reShare)}</small></div>
        <div className="card"><span>With your RE, new rules</span><b>{lakh(n.cost.after)}</b><small>saves {pct(n.cost.savingPct)} · RE share {pct(n.reShare)}</small></div>
        <div className="card"><span>New rules against old</span><b className={o.cost.after - n.cost.after >= 0 ? "good" : "bad"}>{o.cost.after - n.cost.after >= 0 ? "Better by " : "Worse by "}{lakh(Math.abs(o.cost.after - n.cost.after))}</b><small>a month</small></div>
      </div>

      <Story res={res} inp={inp} />

      <h2>Step 3 · See why</h2>
      <SizeAnswer inp={inp} />
      <div className="sim-figs">
        <BillBars res={res} />
        <SurplusFlow res={res} />
      </div>
      <SlotRibbon res={res} inp={inp} />

      <h3 style={{ marginTop: 28 }}>Side by side</h3>
      <div className="sim-scroll card"><table className="sim-table sim-cmp">
        <thead><tr><th /><th>Old rules</th><th>New rules</th></tr></thead>
        <tbody>
          <tr className="sim-group"><th colSpan={3}>How banking is counted</th></tr>
          <tr><th>Banking periods</th><td>Your tariff&apos;s {res.old.slots.length} time-of-day periods</td><td>{band.slots.length === 1 ? "No slots" : `${band.slots.length} slots a day`} ({band.label} band)</td></tr>
          <tr><th>Moving banked power to another time</th><td>Only to a cheaper period</td><td>Any slot, dearest first, for a charge</td></tr>
          <tr className="sim-group"><th colSpan={3}>Energy this month (kWh)</th></tr>
          <tr><th>Surplus sent to the bank</th><td>{num(o.banked)}</td><td>{num(n.banked)}</td></tr>
          <tr><th>Kept by the discom as banking charge</th><td>{num(o.kept)}</td><td>{num(n.kept)}</td></tr>
          <tr><th>Used in the same slot</th><td>{num(o.same)}</td><td>{num(n.same)}</td></tr>
          <tr><th>Used in another slot</th><td>{num(o.cross)}</td><td>{num(n.cross)}</td></tr>
          <tr><th>Lapsed at month end</th><td>{num(o.lapsed)}</td><td>{num(n.lapsed)}</td></tr>
          <tr><th>Bought from the discom</th><td>{num(o.discom)}</td><td>{num(n.discom)}</td></tr>
          <tr className="sim-group"><th colSpan={3}>Money this month</th></tr>
          <tr><th>Discom energy charges</th><td>{inr(o.cost.grid)}</td><td>{inr(n.cost.grid)}</td></tr>
          <tr><th>Rooftop ({kwh(m.rooftopGen)})</th><td>{inr(o.cost.rooftop)}</td><td>{inr(n.cost.rooftop)}</td></tr>
          <tr><th>Open access RE ({kwh(m.oaGen)} at the plant)</th><td>{inr(o.cost.oa)}</td><td>{inr(n.cost.oa)}</td></tr>
          <tr><th>Battery</th><td>{inr(o.cost.bess)}</td><td>{inr(n.cost.bess)}</td></tr>
          <tr><th>Fixed standby charge</th><td>none</td><td>{inr(n.cost.fsc)}</td></tr>
          <tr><th>Fixed banking charge</th><td>none (8% in kind)</td><td>{inr(n.cost.fbc)}</td></tr>
          <tr><th>Variable banking charge</th><td>none</td><td>{inr(n.cost.vbc)}</td></tr>
          <tr><th>Paid for lapsed energy</th><td>nothing</td><td>−{inr(n.cost.lapseCredit)}</td></tr>
          <tr className="sim-total"><th>Monthly total</th><td>{inr(o.cost.after)}</td><td>{inr(n.cost.after)}</td></tr>
        </tbody>
      </table></div>

      <div className="card sim-band">
        <p className="eyebrow">Your band under the new rules · Reg. 21.3</p>
        <h3>Contracted RE capacity {num(res.contractedRe)} kW: {band.label}</h3>
        <p>{band.settlement} settlement. {band.note}</p>
        <p className="small muted">Contracted RE capacity adds up rooftop, open access and captive RE; batteries are left out. Fixed standby charge {band.fsc ? "applies" : "does not apply"} ·
          fixed and variable banking charges {band.bankCharges ? (inp.banking.opt ? "apply (you opted for banking)" : "apply only if you opt for banking") : "do not apply"} ·
          unused banked energy bought at {band.key === "le3" ? "APPC-RE" : "12% of APPC-RE"}.</p>
      </div>
      <details className="sim-more"><summary>All six bands under the new rules</summary><BandTable current={band.key} /></details>

      <h2>Step 4 · The detail, hour by hour</h2>

      <div className="sim-head"><h3>A typical day</h3><Toggle rule={rule} set={setRule} /></div>
      <Dispatch res={res} st={st} />

      <div className="sim-head"><h3>Banking, slot by slot (month)</h3><Toggle rule={rule} set={setRule} /></div>
      <p className="muted small">{rule === "old"
        ? "Old rules: surplus in each tariff period, less 8% kept by the discom, is set against the same period on other days; anything left can only go to a cheaper period; the rest lapses unpaid."
        : `New rules: surplus is set against the same slot on other days, then against other slots from the dearest down (variable banking charge), and what is left lapses at ${band.key === "le3" ? "APPC-RE" : "12% of APPC-RE"} (Reg. 21.4, 21.5).${band.cap30 ? " Above 5 MW, banked energy can cover at most 30% of what you take from the discom in each slot." : ""}`}</p>
      <SlotTable st={st} />

      {res.checks.length > 0 && <>
        <h3 style={{ marginTop: 28 }}>Other rules to check</h3>
        <ul className="sim-checks">{res.checks.map((k, idx) => <li key={idx} className={k.ok === false ? "bad" : k.ok ? "good" : ""}>
          <b>{k.ok === false ? "✗" : k.ok ? "✓" : "•"}</b> {k.text} <a href={REG} className="small">{k.ref}</a></li>)}</ul>
      </>}

      <details className="card sim-gloss">
        <summary>Words used on this page</summary>
        <dl>
          <dt>Banking</dt><dd>Surplus RE you send to the grid is held as a credit by the discom and set against power you take at other times in the month.</dd>
          <dt>Slot or period</dt><dd>A block of hours in the day. Banked power is matched slot by slot: first within the same slot on other days, then, if the rules allow, across slots.</dd>
          <dt>Contracted RE capacity</dt><dd>All your RE added up: rooftop, open access and captive. Batteries are left out. It decides your band under the new rules.</dd>
          <dt>Lapse</dt><dd>Banked surplus not used by the end of the month. Under the old rules it earned nothing (the generator could get renewable energy certificates). Under the new rules the discom buys it at 12% of APPC-RE (APPC-RE up to 3 kW).</dd>
          <dt>APPC-RE</dt><dd>The discom&apos;s average price for the renewable power it buys.</dd>
          <dt>Fixed standby charge</dt><dd>A monthly charge per kW of contracted RE, paid because the discom stands ready to supply you when your RE does not. New in 2026.</dd>
          <dt>Fixed and variable banking charges</dt><dd>The cost of banking under the new rules: a monthly charge per kW, and a charge for every unit moved from one slot to another. They replace the old 8% kept in kind.</dd>
        </dl>
      </details>
    </div>
  );
}
