"use client";
import { useEffect, useMemo, useState } from "react";
import { DEFAULTS, LOADS, SOLAR, WIND, simulate, type Inputs, type Profile, type Result } from "@/lib/mhSim";

const REG = "/regulations/merc/distribution-open-access-2026";
const KEY = "mh-re-sim-v1";
const inr = (n: number) => "Rs " + Math.round(n).toLocaleString("en-IN");
const lakh = (n: number) => (Math.abs(n) >= 1e5 ? `Rs ${(n / 1e5).toLocaleString("en-IN", { maximumFractionDigits: 2 })} lakh` : inr(n));
const kwh = (n: number) => `${Math.round(n).toLocaleString("en-IN")} kWh`;
const pct = (n: number) => `${n.toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`;
const COLORS = { rooftop: "#e3b341", oa: "#6ee58a", battery: "#82aaff", bank: "#d08bf0", discom: "#6b7890" };

type Setter = (f: (i: Inputs) => Inputs) => void;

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

function Dispatch({ res }: { res: Result }) {
  const H = res.hours;
  const parts = H.map((x) => {
    const rooftop = Math.min(x.load, x.rooftop);
    const oa = Math.min(x.load - rooftop, x.oa);
    return { rooftop, oa, battery: x.fromBattery, bank: x.fromBank, discom: x.discom, toBattery: x.toBattery, surplus: x.surplus, load: x.load };
  });
  const top = Math.max(1, ...parts.map((p) => p.rooftop + p.oa + p.battery + p.bank + p.discom), ...parts.map((p) => p.load));
  const bottom = Math.max(...parts.map((p) => p.toBattery + p.surplus), 0);
  const W = 720, padL = 44, padR = 8, padT = 10, plotH = 220, negH = bottom > 0 ? Math.max(40, (plotH * bottom) / top) : 0, padB = 26;
  const Ht = padT + plotH + negH + padB, bw = (W - padL - padR) / 24, y0 = padT + plotH, k = plotH / top;
  const ticks = [0, top / 2, top].map((t) => Math.round(t));
  const order: [keyof typeof COLORS, string][] = [["rooftop", "Rooftop, used on site"], ["oa", "Open access RE, used in the hour"], ["battery", "Battery discharge"], ["bank", "Banked energy set off"], ["discom", "Bought from the discom"]];
  return (
    <figure className="card chart sim-chart">
      <figcaption><b>A typical day: where each hour&apos;s power comes from</b><span>kWh per hour · bars below the line are surplus</span></figcaption>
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
        <li><i style={{ background: COLORS.bank, opacity: 0.55 }} />Surplus to the bank</li>
      </ul>
      <p className="chart-note">Banked energy and discom purchases are settlement figures spread over the hours of each banking slot; physically, the grid supplies both.</p>
      <details className="chart-data"><summary>Hour-by-hour table</summary><div className="sim-scroll"><table>
        <thead><tr><th>Hour</th><td>Load</td><td>Rooftop</td><td>OA RE</td><td>Battery</td><td>Bank</td><td>Discom</td><td>Surplus</td><td>Rs/kWh</td></tr></thead>
        <tbody>{H.map((x, h) => <tr key={h}><th>{String(h).padStart(2, "0")}-{String(h + 1).padStart(2, "0")}</th><td>{Math.round(x.load)}</td><td>{Math.round(parts[h].rooftop)}</td><td>{Math.round(parts[h].oa)}</td>
          <td>{Math.round(x.fromBattery - x.toBattery)}</td><td>{Math.round(x.fromBank)}</td><td>{Math.round(x.discom)}</td><td>{Math.round(x.surplus)}</td><td>{x.rate.toFixed(2)}</td></tr>)}</tbody>
      </table></div></details>
    </figure>
  );
}

export default function MhSimulator() {
  const [inp, setInp] = useState<Inputs>(DEFAULTS);
  const [peak, setPeak] = useState(700);
  useEffect(() => { try { const s = localStorage.getItem(KEY); if (s) setInp({ ...DEFAULTS, ...JSON.parse(s) }); } catch { /* storage unavailable */ } }, []);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(inp)); } catch { /* storage unavailable */ } }, [inp]);
  const set: Setter = (f) => setInp((i) => f(i));
  const res = useMemo(() => simulate(inp), [inp]);
  const { band, month: m, cost: c } = res;
  const fy = (y: number) => `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
  const src = (key: "oaSolar" | "oaWind", label: string, preset: Profile) => (
    <fieldset className="card sim-card">
      <legend>{label}</legend>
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
      <h2>1. Your inputs</h2>
      <p className="muted small">Every value is yours to enter; the starting numbers are only an example. Nothing you type leaves this browser.
        <button type="button" className="chip" style={{ marginLeft: 10 }} onClick={() => setInp(DEFAULTS)}>Reset to example</button></p>
      <div className="sim-grid">
        <fieldset className="card sim-card">
          <legend>Your site and tariff</legend>
          <div className="sim-row">
            <label className="sim-field"><span>Year</span><span className="sim-input"><select value={inp.fy} onChange={(e) => set((i) => ({ ...i, fy: Number(e.target.value) }))}>
              {[2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033, 2034, 2035, 2036].map((y) => <option key={y} value={y}>FY {fy(y)}</option>)}</select></span></label>
            <Num label="Days in the month" value={inp.days} onChange={(v) => set((i) => ({ ...i, days: Math.max(1, Math.min(31, v)) }))} />
            <Num label="Contract demand" unit="kVA" value={inp.contractDemandKva} onChange={(v) => set((i) => ({ ...i, contractDemandKva: v }))} />
            <Num label="Discom energy charge" unit="Rs/kWh" step={0.01} value={inp.baseRate} onChange={(v) => set((i) => ({ ...i, baseRate: v }))} />
          </div>
          <p className="sim-sub">Time-of-day adjustments to the energy charge (Rs/kWh, negative for a rebate)</p>
          <div className="sim-tod">{inp.tod.map((b, n) => (
            <div key={n} className="sim-tod-row">
              <Num label="From" unit="h" value={b.from} onChange={(v) => set((i) => ({ ...i, tod: i.tod.map((x, j) => (j === n ? { ...x, from: v } : x)) }))} />
              <Num label="To" unit="h" value={b.to} onChange={(v) => set((i) => ({ ...i, tod: i.tod.map((x, j) => (j === n ? { ...x, to: v } : x)) }))} />
              <Num label="Adjustment" unit="Rs/kWh" step={0.01} min={-100} value={b.adj} onChange={(v) => set((i) => ({ ...i, tod: i.tod.map((x, j) => (j === n ? { ...x, adj: v } : x)) }))} />
              <button type="button" className="chip" aria-label="Remove this band" onClick={() => set((i) => ({ ...i, tod: i.tod.filter((_, j) => j !== n) }))}>×</button>
            </div>))}
            <button type="button" className="chip" onClick={() => set((i) => ({ ...i, tod: [...i.tod, { from: 0, to: 0, adj: 0 }] }))}>Add a band</button>
          </div>
          <ProfileEditor title="Load profile" unit="kW" profile={inp.load} onChange={(p) => set((i) => ({ ...i, load: p }))}
            presets={Object.values(LOADS).map((l) => ({ label: l.label, apply: () => set((i) => ({ ...i, load: l.profile(peak) })) }))} />
          <div className="sim-row"><Num label="Peak load for the presets" unit="kW" value={peak} onChange={setPeak} /></div>
          <p className="muted small">Monthly consumption: {kwh(m.load)}</p>
        </fieldset>

        <fieldset className="card sim-card">
          <legend>Rooftop solar (on site)</legend>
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
          <div className="sim-row">
            <Num label="Energy" unit="kWh" value={inp.bess.kwh} onChange={(v) => set((i) => ({ ...i, bess: { ...i.bess, kwh: v } }))} />
            <Num label="Power" unit="kW" value={inp.bess.kw} onChange={(v) => set((i) => ({ ...i, bess: { ...i.bess, kw: v } }))} />
            <Num label="Round-trip efficiency" unit="%" value={inp.bess.eff} onChange={(v) => set((i) => ({ ...i, bess: { ...i.bess, eff: v } }))} />
            <Num label="Monthly cost" hint="EMI or lease" unit="Rs" value={inp.bess.monthlyCost} onChange={(v) => set((i) => ({ ...i, bess: { ...i.bess, monthlyCost: v } }))} />
          </div>
          <p className="muted small">Charges from your own surplus and discharges in the dearest deficit hours first. Storage does not count towards contracted RE capacity.</p>
        </fieldset>

        <fieldset className="card sim-card">
          <legend>Banking and charges</legend>
          <label className="sim-check"><input type="checkbox" checked={inp.banking.opt} onChange={(e) => set((i) => ({ ...i, banking: { ...i.banking, opt: e.target.checked } }))} /> <span>Opt for banking</span></label>
          <label className="sim-check"><input type="checkbox" checked={inp.mayNotify} onChange={(e) => set((i) => ({ ...i, mayNotify: e.target.checked }))} /> <span>Also apply the slot changes MERC <em>may</em> notify (2030 and 2035)</span></label>
          <div className="sim-row">
            <Num label="Fixed standby charge" unit="Rs/kW/month" step={0.01} value={inp.banking.fsc} onChange={(v) => set((i) => ({ ...i, banking: { ...i.banking, fsc: v } }))} />
            <Num label="Fixed banking charge" unit="Rs/kW/month" step={0.01} value={inp.banking.fbc} onChange={(v) => set((i) => ({ ...i, banking: { ...i.banking, fbc: v } }))} />
            <Num label="Variable banking charge" unit="Rs/kWh" step={0.01} value={inp.banking.vbc} onChange={(v) => set((i) => ({ ...i, banking: { ...i.banking, vbc: v } }))} />
            <Num label="APPC-RE" hint="discom's average RE purchase price" unit="Rs/kWh" step={0.01} value={inp.banking.appcRe} onChange={(v) => set((i) => ({ ...i, banking: { ...i.banking, appcRe: v } }))} />
          </div>
          <p className="warn small">MERC has not yet set the standby and banking charges; they come in the next tariff order (Reg. 21.9). Try a few values.</p>
        </fieldset>
      </div>

      <h2>2. Results for one month</h2>
      <div className="sim-kpis">
        <div className="card"><span>Energy bill before</span><b>{lakh(c.before)}</b></div>
        <div className="card"><span>After the transition</span><b>{lakh(c.after)}</b></div>
        <div className="card"><span>Saving</span><b className={c.saving >= 0 ? "good" : "bad"}>{lakh(c.saving)} · {pct(c.savingPct)}</b></div>
        <div className="card"><span>Share of consumption from RE</span><b>{pct(res.reShare)}</b></div>
        <div className="card"><span>Surplus that lapses</span><b className={m.lapsed > 0 ? "warn" : ""}>{kwh(m.lapsed)}</b></div>
      </div>

      <div className="card sim-band">
        <p className="eyebrow">Your banking band · Reg. 21.3</p>
        <h3>Contracted RE capacity {Math.round(res.contractedRe).toLocaleString("en-IN")} kW: {band.label}</h3>
        <p>{band.settlement} settlement. {band.note}</p>
        <p className="small muted">Fixed standby charge {band.fsc ? "applies" : "does not apply"} · fixed and variable banking charges {band.bankCharges ? (inp.banking.opt ? "apply (you opted for banking)" : "apply only if you opt for banking") : "do not apply"} ·
          unused banked energy bought at {band.key === "le3" ? "APPC-RE" : "12% of APPC-RE"} ({c.lapseRate.toFixed(2)} Rs/kWh).</p>
      </div>

      <Dispatch res={res} />

      <h3 style={{ marginTop: 28 }}>Banking settlement by slot (month)</h3>
      <p className="muted small">Surplus in a slot is first set against the same slot on other days, then against other slots from the dearest down
        (variable banking charge), and what is left lapses (Reg. 21.4, 21.5).{band.cap30 && " Above 5 MW, banked energy can cover at most 30% of discom consumption in each slot."}</p>
      <div className="sim-scroll card"><table className="sim-table">
        <thead><tr><th>Slot</th><th>Rs/kWh</th><th>Consumption</th><th>Surplus banked</th><th>Shortfall</th><th>Same-slot set-off</th><th>Cross-slot set-off</th><th>From the discom</th></tr></thead>
        <tbody>{res.slots.map((s) => <tr key={s.label}><th>{s.label}</th><td>{s.rate.toFixed(2)}</td><td>{Math.round(s.consumption).toLocaleString("en-IN")}</td><td>{Math.round(s.surplus).toLocaleString("en-IN")}</td>
          <td>{Math.round(s.deficit).toLocaleString("en-IN")}</td><td>{Math.round(s.same).toLocaleString("en-IN")}</td><td>{Math.round(s.cross).toLocaleString("en-IN")}</td><td>{Math.round(s.discom).toLocaleString("en-IN")}</td></tr>)}</tbody>
        <tfoot><tr><th>Total, kWh</th><td /><td>{Math.round(m.load).toLocaleString("en-IN")}</td><td>{Math.round(m.banked).toLocaleString("en-IN")}</td><td>{Math.round(m.load - m.reDirect - m.batteryOut).toLocaleString("en-IN")}</td>
          <td>{Math.round(m.sameSlot).toLocaleString("en-IN")}</td><td>{Math.round(m.crossSlot).toLocaleString("en-IN")}</td><td>{Math.round(m.discom).toLocaleString("en-IN")}</td></tr></tfoot>
      </table></div>

      <h3 style={{ marginTop: 28 }}>Where the money goes (month)</h3>
      <div className="sim-scroll card"><table className="sim-table sim-cost">
        <tbody>
          <tr><th>Discom energy charges, before</th><td>{inr(c.before)}</td></tr>
          <tr><th>Discom energy charges, after ({kwh(m.discom)})</th><td>{inr(c.grid)}</td></tr>
          <tr><th>Rooftop generation ({kwh(m.rooftopGen)})</th><td>{inr(c.rooftop)}</td></tr>
          <tr><th>Open access RE ({kwh(m.oaGen)} at the plant, {kwh(m.oaDelivered)} at your meter)</th><td>{inr(c.oa)}</td></tr>
          <tr><th>Battery</th><td>{inr(c.bess)}</td></tr>
          <tr><th>Fixed standby charge</th><td>{inr(c.fsc)}</td></tr>
          <tr><th>Fixed banking charge</th><td>{inr(c.fbc)}</td></tr>
          <tr><th>Variable banking charge ({kwh(m.crossSlot)} moved between slots)</th><td>{inr(c.vbc)}</td></tr>
          <tr><th>Credit for lapsed surplus ({kwh(m.lapsed)})</th><td>−{inr(c.lapseCredit)}</td></tr>
          <tr className="sim-total"><th>Total after</th><td>{inr(c.after)}</td></tr>
        </tbody>
      </table></div>

      {res.checks.length > 0 && <>
        <h3 style={{ marginTop: 28 }}>Rules to check</h3>
        <ul className="sim-checks">{res.checks.map((k, n) => <li key={n} className={k.ok === false ? "bad" : k.ok ? "good" : ""}>
          <b>{k.ok === false ? "✗" : k.ok ? "✓" : "•"}</b> {k.text} <a href={REG} className="small">{k.ref}</a></li>)}</ul>
      </>}
    </div>
  );
}
