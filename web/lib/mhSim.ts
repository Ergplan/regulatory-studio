/**
 * Maharashtra RE transition simulator: one typical day, repeated for a month, settled twice:
 *  - "old": MERC (Distribution Open Access) Regulations, 2016 as amended in 2019 and 2023 (in force until
 *    20 December 2026): monthly banking by the tariff's ToD slots, energy banked in a dearer slot usable in a
 *    cheaper one but not the reverse, 8% of banked energy kept by the discom, unused energy lapses unpaid,
 *    no standby charge.
 *  - "new": MERC (Distribution Open Access) Regulations, 2026 (banking: Reg. 21; credit order: Reg. 15.13;
 *    eligibility: Reg. 4; storage mandate: Reg. 3.2).
 * Every number is entered by the user; nothing is fetched. Pure functions, so the page renders without JavaScript.
 */

export type Profile = number[]; // 24 values: kW for load, fraction of capacity (0-1) for generators

export interface TodBand { from: number; to: number; adj: number } // hours [from, to), Rs/kWh added to base
export interface Source { kw: number; profile: Profile; ppa: number; charges: number; loss: number } // loss in %

export interface Inputs {
  fy: number;                 // financial year starting April of this year (2026 = FY 2026-27)
  mayNotify: boolean;         // also apply changes the regulations say MERC "may" notify from that year
  days: number;
  contractDemandKva: number;
  load: Profile;
  baseRate: number;
  tod: TodBand[];
  rooftop: { kw: number; profile: Profile; cost: number };
  oaSolar: Source;
  oaWind: Source;
  bess: { kwh: number; kw: number; eff: number; monthlyCost: number };
  banking: { opt: boolean; fsc: number; fbc: number; vbc: number; appcRe: number };
}

export interface SlotDef { label: string; hours: number[] }
export interface Band {
  key: string; label: string; settlement: "Annual" | "Monthly"; slots: SlotDef[];
  fsc: boolean; bankCharges: boolean; cap30: boolean; note: string;
}

const HOURS = [...Array(24).keys()];
const r = (n: number, d = 0) => Math.round(n * 10 ** d) / 10 ** d;
const hh = (h: number) => String(h).padStart(2, "0");
const ranges = (rs: [number, number][]): SlotDef[] => rs.map(([a, b]) => ({ label: `${hh(a)}-${hh(b)}`, hours: HOURS.filter((h) => h >= a && h < b) }));

const S4 = ranges([[0, 6], [6, 9], [9, 17], [17, 24]]);
const S8_3H = ranges([[0, 3], [3, 6], [6, 9], [9, 12], [12, 15], [15, 18], [18, 21], [21, 24]]);
const S8 = ranges([[0, 3], [3, 6], [6, 9], [9, 12], [12, 15], [15, 17], [17, 21], [21, 24]]);
const S24 = ranges(HOURS.map((h) => [h, h + 1]));
const ONE = ranges([[0, 24]]);

export const OLD_BANKING_CHARGE = 0.08; // in kind, of energy banked (DOA Second Amendment Regulations, 2023)

/** Banking band for a contracted RE capacity (kW, storage excluded), per the table in Reg. 21.3. */
export function bandFor(kw: number, fy: number, mayNotify: boolean): Band {
  if (kw <= 3) return { key: "le3", label: "Up to 3 kW", settlement: "Annual", slots: ONE, fsc: false, bankCharges: false, cap30: false,
    note: "Annual settlement, no time slots and no banking or standby charges; unused energy bought at APPC-RE." };
  if (kw < 10) {
    const later = mayNotify && fy >= 2035;
    return { key: "3to10", label: "3 kW to under 10 kW", settlement: "Monthly", slots: later ? S8 : ONE, fsc: later, bankCharges: later, cap30: false,
      note: later ? "From 1 April 2035 MERC may notify 8 slots and the fixed standby charge (applied because you chose to include such changes)."
        : "Monthly settlement with no time slots and no fixed standby charge until 31 March 2035." };
  }
  if (kw < 100) {
    const eight = fy >= 2030;
    return { key: "10to100", label: "10 kW to under 100 kW", settlement: "Monthly", slots: eight ? S8_3H : S4, fsc: true, bankCharges: true, cap30: false,
      note: eight ? "8 banking slots of three hours each (from 1 April 2030)." : "4 banking slots a day: 00-06, 06-09, 09-17, 17-24 (8 three-hour slots from 1 April 2030)." };
  }
  if (kw < 1000) {
    const hourly = mayNotify && fy >= 2035;
    return { key: "100to1000", label: "100 kW to under 1 MW", settlement: "Monthly", slots: hourly ? S24 : S8, fsc: true, bankCharges: true, cap30: false,
      note: hourly ? "24 hourly slots, which MERC may notify from 1 April 2035." : "8 banking slots a day (24 hourly slots may be notified from 1 April 2035)." };
  }
  if (kw < 5000) {
    const hourly = mayNotify && fy >= 2030;
    return { key: "1to5mw", label: "1 MW to under 5 MW", settlement: "Monthly", slots: hourly ? S24 : S8, fsc: true, bankCharges: true, cap30: false,
      note: hourly ? "24 hourly slots, which MERC may notify from 1 April 2030." : "8 banking slots a day (24 hourly slots may be notified from 1 April 2030)." };
  }
  return { key: "ge5mw", label: "5 MW and above", settlement: "Monthly", slots: S24, fsc: true, bankCharges: true, cap30: true,
    note: "24 hourly slots; banked energy can cover at most 30% of what you take from the discom in each slot (96 slots may be notified from 1 April 2035)." };
}

/** Old rules: the slots are the time-of-day periods of your tariff. Hours not in any band you entered form one more slot. */
export function oldSlots(i: Inputs): SlotDef[] {
  const taken = new Set<number>(); const out: SlotDef[] = [];
  for (const b of i.tod) {
    const hours = HOURS.filter((h) => h >= b.from && h < b.to && !taken.has(h));
    if (!hours.length) continue;
    hours.forEach((h) => taken.add(h));
    out.push({ label: `${hh(b.from)}-${hh(b.to)}`, hours });
  }
  const rest = HOURS.filter((h) => !taken.has(h));
  if (rest.length) out.push({ label: out.length ? "Other hours" : "00-24", hours: rest });
  return out;
}

export function gridRates(i: Inputs): number[] {
  return HOURS.map((h) => i.baseRate + i.tod.filter((b) => h >= b.from && h < b.to).reduce((s, b) => s + b.adj, 0));
}

export interface Hour { h: number; load: number; rate: number; rooftop: number; oa: number; toBattery: number; fromBattery: number; surplus: number; deficit: number }
export interface SlotRow { label: string; hours: number[]; rate: number; consumption: number; surplus: number; deficit: number; kept: number; same: number; cross: number; discom: number }
export interface Settlement {
  rule: "old" | "new"; slots: SlotRow[]; fromBank: number[]; discomH: number[];   // per hour, kWh per day
  banked: number; kept: number; same: number; cross: number; lapsed: number; discom: number;
  cost: { grid: number; rooftop: number; oa: number; bess: number; fsc: number; fbc: number; vbc: number; lapseCredit: number; after: number; saving: number; savingPct: number; lapseRate: number };
  reShare: number;
}
export interface Check { ok: boolean | null; text: string; ref: string }
export interface Result {
  contractedRe: number; band: Band; hours: Hour[]; before: number;
  month: { load: number; rooftopGen: number; oaGen: number; oaDelivered: number; reDirect: number; batteryOut: number; batteryIn: number; surplus: number };
  old: Settlement; neu: Settlement; checks: Check[];
}

interface SettleOpts { banking: boolean; keep: number; cap30: boolean; downOnly: boolean }
type Work = SlotRow & { left: number; cap: number };

/** Monthly banking: same slot across days first, then other slots (dearest first), then what is left lapses. */
function settle(hours: Hour[], defs: SlotDef[], D: number, o: SettleOpts) {
  const rows: Work[] = defs.map((s) => {
    const hs = s.hours.map((h) => hours[h]);
    const deficit = hs.reduce((t, x) => t + x.deficit, 0) * D;
    const surplus = hs.reduce((t, x) => t + x.surplus, 0) * D;
    const kept = o.banking ? surplus * o.keep : 0;
    const cap = o.cap30 ? 0.3 * deficit : Infinity;
    const same = o.banking ? Math.min(surplus - kept, deficit, cap) : 0;
    return { label: s.label, hours: s.hours, rate: hs.reduce((t, x) => t + x.rate, 0) / hs.length, consumption: hs.reduce((t, x) => t + x.load, 0) * D,
      surplus, deficit, kept, same, cross: 0, discom: 0, left: surplus - kept - same, cap };
  });
  if (o.banking) {
    const byRate = [...rows].sort((a, b) => b.rate - a.rate);
    for (const s of byRate) {                     // the dearest slot is served first
      let need = Math.max(0, Math.min(s.deficit, s.cap) - s.same);
      for (const src of byRate) {                 // old rules: only from slots at least as dear
        if (need <= 0) break;
        if (src === s || src.left <= 0 || (o.downOnly && src.rate < s.rate - 1e-9)) continue;
        const t = Math.min(need, src.left); src.left -= t; s.cross += t; need -= t;
      }
    }
  }
  const fromBank = HOURS.map(() => 0), discomH = HOURS.map(() => 0);
  for (const s of rows) {
    s.discom = s.deficit - s.same - s.cross;
    const def = s.hours.reduce((t, h) => t + hours[h].deficit, 0);
    for (const h of s.hours) {
      fromBank[h] = def > 0 ? ((s.same + s.cross) / D) * (hours[h].deficit / def) : 0;
      discomH[h] = hours[h].deficit - fromBank[h];
    }
  }
  const sum = (f: (s: Work) => number) => rows.reduce((t, s) => t + f(s), 0);
  const banked = sum((s) => s.surplus);
  const slots: SlotRow[] = rows.map((s) => ({ label: s.label, hours: s.hours, rate: s.rate, consumption: s.consumption, surplus: s.surplus, deficit: s.deficit,
    kept: s.kept, same: s.same, cross: s.cross, discom: s.discom }));
  return { slots, fromBank, discomH, banked, kept: sum((s) => s.kept), same: sum((s) => s.same), cross: sum((s) => s.cross),
    lapsed: o.banking ? sum((s) => s.left) : banked, discom: sum((s) => s.discom) };
}

/** Runs the month. Order within an hour: rooftop on site, then open access RE, storage, then banking and the discom. */
export function simulate(i: Inputs): Result {
  const rate = gridRates(i);
  const contractedRe = i.rooftop.kw + i.oaSolar.kw + i.oaWind.kw;
  const band = bandFor(contractedRe, i.fy, i.mayNotify);
  const deliv = (s: Source, h: number) => s.kw * (s.profile[h] ?? 0) * (1 - s.loss / 100);
  const D = Math.max(1, i.days);

  const base = HOURS.map((h) => {
    const load = Math.max(0, i.load[h] ?? 0);
    const rooftop = i.rooftop.kw * (i.rooftop.profile[h] ?? 0);
    const oa = deliv(i.oaSolar, h) + deliv(i.oaWind, h);
    return { h, load, rate: rate[h], rooftop, oa, net: load - rooftop - oa };
  });

  // Behind-the-meter storage on a daily cycle: charge from surplus in time order, discharge into the
  // deficit hours with the highest grid rate first. Steady state, so carry-over between days is ignored.
  const eff = Math.min(1, Math.max(0.5, i.bess.eff / 100));
  let stored = 0;
  const toB = HOURS.map(() => 0), fromB = HOURS.map(() => 0);
  if (i.bess.kwh > 0 && i.bess.kw > 0) {
    for (const b of base) if (b.net < 0) {
      const c = Math.max(0, Math.min(-b.net, i.bess.kw, (i.bess.kwh - stored) / eff));
      toB[b.h] = c; stored += c * eff;
    }
    for (const b of [...base].filter((x) => x.net > 0).sort((a, c) => c.rate - a.rate)) {
      const d = Math.min(b.net, i.bess.kw, stored); fromB[b.h] = d; stored -= d;
    }
  }
  const hours: Hour[] = base.map((b) => ({ h: b.h, load: b.load, rate: b.rate, rooftop: b.rooftop, oa: b.oa, toBattery: toB[b.h], fromBattery: fromB[b.h],
    surplus: Math.max(0, -b.net - toB[b.h]), deficit: Math.max(0, b.net - fromB[b.h]) }));

  const genAt = (s: Source) => s.kw * s.profile.reduce((t, v) => t + v, 0) * D;
  const load = hours.reduce((t, x) => t + x.load, 0) * D;
  const rooftopGen = hours.reduce((t, x) => t + x.rooftop, 0) * D;
  const oaGen = genAt(i.oaSolar) + genAt(i.oaWind);
  const oaDelivered = hours.reduce((t, x) => t + x.oa, 0) * D;
  const batteryOut = hours.reduce((t, x) => t + x.fromBattery, 0) * D;
  const batteryIn = hours.reduce((t, x) => t + x.toBattery, 0) * D;
  const reDirect = load - hours.reduce((t, x) => t + x.deficit, 0) * D - batteryOut;
  const surplus = hours.reduce((t, x) => t + x.surplus, 0) * D;
  const before = hours.reduce((t, x) => t + x.load * x.rate, 0) * D;
  const common = {
    rooftop: rooftopGen * i.rooftop.cost,
    oa: genAt(i.oaSolar) * i.oaSolar.ppa + genAt(i.oaWind) * i.oaWind.ppa
      + HOURS.reduce((t, h) => t + deliv(i.oaSolar, h) * i.oaSolar.charges + deliv(i.oaWind, h) * i.oaWind.charges, 0) * D,
    bess: i.bess.kwh > 0 ? i.bess.monthlyCost : 0,
  };
  const finish = (rule: "old" | "new", st: ReturnType<typeof settle>, extra: { fsc: number; fbc: number; vbc: number; lapseRate: number }): Settlement => {
    const grid = HOURS.reduce((t, h) => t + st.discomH[h] * hours[h].rate, 0) * D;
    const lapseCredit = st.lapsed * extra.lapseRate;
    const after = grid + common.rooftop + common.oa + common.bess + extra.fsc + extra.fbc + extra.vbc - lapseCredit;
    return { rule, ...st, cost: { grid, ...common, ...extra, lapseCredit, after, saving: before - after, savingPct: before > 0 ? (100 * (before - after)) / before : 0 },
      reShare: load > 0 ? (100 * (load - st.discom)) / load : 0 };
  };

  // Old rules: tariff ToD slots, 8% kept in kind, dearer-to-cheaper only, unused lapses unpaid, no standby charge.
  const old = finish("old", settle(hours, oldSlots(i), D, { banking: true, keep: OLD_BANKING_CHARGE, cap30: false, downOnly: true }),
    { fsc: 0, fbc: 0, vbc: 0, lapseRate: 0 });

  // New rules.
  const banking = band.key === "le3" || i.banking.opt;
  const ns = settle(hours, band.slots, D, { banking, keep: 0, cap30: band.cap30, downOnly: false });
  const neu = finish("new", ns, {
    fsc: band.fsc ? i.banking.fsc * contractedRe : 0,
    fbc: band.bankCharges && i.banking.opt ? i.banking.fbc * contractedRe : 0,
    vbc: band.bankCharges && i.banking.opt ? i.banking.vbc * ns.cross : 0,
    lapseRate: (band.key === "le3" ? 1 : 0.12) * i.banking.appcRe,
  });

  return { contractedRe, band, hours, before, month: { load, rooftopGen, oaGen, oaDelivered, reDirect, batteryOut, batteryIn, surplus }, old, neu, checks: checks(i, contractedRe) };
}

function checks(i: Inputs, contractedRe: number): Check[] {
  const oa = i.oaSolar.kw + i.oaWind.kw;
  const out: Check[] = [];
  if (oa > 0) {
    out.push({ ok: i.contractDemandKva >= 100, ref: "Reg. 4",
      text: `Green energy open access needs a contract demand of 100 kW or more (connections in the same MSEDCL circle may be added together); yours is ${r(i.contractDemandKva)} kVA. This is unchanged.` });
    out.push({ ok: oa <= 1.5 * i.contractDemandKva, ref: "Reg. 4",
      text: `Open access RE capacity may be up to 1.5 times contract demand (${r(1.5 * i.contractDemandKva)} here); you entered ${r(oa)} kW.` });
    for (const [name, s] of [["solar", i.oaSolar], ["wind", i.oaWind]] as const) {
      if (s.kw >= 500 && s.kw < 5000) {
        const late = i.fy >= 2030;
        out.push({ ok: null, ref: "Reg. 3.2",
          text: `New: a new ${r(s.kw)} kW ${name} plant on the distribution network must now carry storage, ${late ? `${r(s.kw * 0.5)} kW for 4 h or ${r(s.kw * 0.25)} kW for 8 h` : `${r(s.kw * 0.5)} kW for 2 h or ${r(s.kw * 0.25)} kW for 4 h`} (connectivity applied for ${late ? "after" : "by"} 31 March 2030). It sits at the plant, raises the plant's cost and is not modelled here.` });
      }
    }
    if (oa > 5000) out.push({ ok: null, ref: "Reg. 15", text: "Partial open access above 5 MW: day-ahead schedules on the discom portal; after the first year, Rs 10/kW a day (up to Rs 50,000 a month) for missing them." });
    out.push({ ok: null, ref: "Reg. 3", text: "New: connectivity is granted as Solar Hour Access (06:00-18:00), Non-Solar Hour Access or both; existing plants become Solar Hour Access after six months unless they commit to inject the storage-mandate energy outside solar hours." });
  }
  if (contractedRe > 3 && !i.banking.opt)
    out.push({ ok: null, ref: "Reg. 21.6", text: "Not opting for banking: the fixed standby charge still applies on contracted RE capacity, and all surplus lapses at 12% of APPC-RE." });
  return out;
}

/* Presets. Values are illustrative and meant to be replaced with the user's own. */
export const SOLAR: Profile = HOURS.map((h) => (h < 6 || h >= 19 ? 0 : r(Math.max(0, Math.sin(((h + 0.5 - 6) / 13) * Math.PI)) * 0.78, 2)));
export const WIND: Profile = [0.42, 0.43, 0.42, 0.4, 0.37, 0.33, 0.28, 0.24, 0.2, 0.18, 0.18, 0.2, 0.23, 0.27, 0.31, 0.35, 0.39, 0.43, 0.46, 0.47, 0.47, 0.46, 0.45, 0.43];
export const LOADS: Record<string, { label: string; profile: (peak: number) => Profile }> = {
  two: { label: "Two shifts (06-22)", profile: (p) => HOURS.map((h) => (h >= 6 && h < 22 ? p : r(p * 0.25))) },
  rtc: { label: "Round the clock", profile: (p) => HOURS.map(() => p) },
  day: { label: "Day shift (09-18)", profile: (p) => HOURS.map((h) => (h >= 9 && h < 18 ? p : r(p * 0.15))) },
};

export const DEFAULTS: Inputs = {
  fy: 2027, mayNotify: false, days: 30, contractDemandKva: 1000,
  load: LOADS.two.profile(700),
  baseRate: 8.5,
  tod: [{ from: 0, to: 6, adj: 0 }, { from: 6, to: 9, adj: 0 }, { from: 9, to: 17, adj: -0.8 }, { from: 17, to: 24, adj: 1.1 }],
  rooftop: { kw: 200, profile: SOLAR, cost: 3.5 },
  oaSolar: { kw: 1300, profile: SOLAR, ppa: 3.9, charges: 2.4, loss: 7 },
  oaWind: { kw: 0, profile: WIND, ppa: 4.6, charges: 2.4, loss: 7 },
  bess: { kwh: 0, kw: 0, eff: 88, monthlyCost: 0 },
  banking: { opt: true, fsc: 0, fbc: 0, vbc: 0, appcRe: 3.0 },
};

/** Ready-made example sites; every value stays editable. */
export const SCENARIOS: { key: string; label: string; blurb: string; peak: number; shape: keyof typeof LOADS; make: () => Inputs }[] = [
  { key: "factory", label: "Two-shift factory, solar", blurb: "700 kW load 06-22, 200 kW rooftop, 1.3 MW open access solar", peak: 700, shape: "two", make: () => DEFAULTS },
  { key: "rtc", label: "Round-the-clock plant, solar + wind", blurb: "1.2 MW load all day, 300 kW rooftop, 1 MW solar, 1 MW wind", peak: 1200, shape: "rtc",
    make: () => ({ ...DEFAULTS, contractDemandKva: 1600, load: LOADS.rtc.profile(1200), rooftop: { ...DEFAULTS.rooftop, kw: 300 },
      oaSolar: { ...DEFAULTS.oaSolar, kw: 1000 }, oaWind: { ...DEFAULTS.oaWind, kw: 1000 } }) },
  { key: "small", label: "Small business, rooftop only", blurb: "60 kW day-shift load, 90 kW rooftop", peak: 60, shape: "day",
    make: () => ({ ...DEFAULTS, contractDemandKva: 100, load: LOADS.day.profile(60), rooftop: { ...DEFAULTS.rooftop, kw: 90 },
      oaSolar: { ...DEFAULTS.oaSolar, kw: 0 }, oaWind: { ...DEFAULTS.oaWind, kw: 0 } }) },
  { key: "large", label: "Large plant, 8 MW solar + battery", blurb: "4 MW two-shift load, 8 MW open access solar, 4 MWh battery", peak: 4000, shape: "two",
    make: () => ({ ...DEFAULTS, contractDemandKva: 6000, load: LOADS.two.profile(4000), rooftop: { ...DEFAULTS.rooftop, kw: 0 },
      oaSolar: { ...DEFAULTS.oaSolar, kw: 8000 }, bess: { kwh: 4000, kw: 2000, eff: 88, monthlyCost: 900000 } }) },
];

/** All bands of Reg. 21.3, for the explainer table. */
export const BAND_TABLE: { key: string; size: string; settle: string; slots: string; charges: string; lapse: string }[] = [
  { key: "le3", size: "Up to 3 kW", settle: "Yearly", slots: "None: any time of day", charges: "None", lapse: "APPC-RE" },
  { key: "3to10", size: "3 kW to under 10 kW", settle: "Monthly", slots: "None until March 2035 (8 may follow)", charges: "None until March 2035", lapse: "12% of APPC-RE" },
  { key: "10to100", size: "10 kW to under 100 kW", settle: "Monthly", slots: "4 a day: 00-06, 06-09, 09-17, 17-24; 8 of 3 h from April 2030", charges: "Standby; banking if you bank", lapse: "12% of APPC-RE" },
  { key: "100to1000", size: "100 kW to under 1 MW", settle: "Monthly", slots: "8 a day: 00-03, 03-06, 06-09, 09-12, 12-15, 15-17, 17-21, 21-24", charges: "Standby; banking if you bank", lapse: "12% of APPC-RE" },
  { key: "1to5mw", size: "1 MW to under 5 MW", settle: "Monthly", slots: "Same 8 a day (24 hourly may follow from April 2030)", charges: "Standby; banking if you bank", lapse: "12% of APPC-RE" },
  { key: "ge5mw", size: "5 MW and above", settle: "Monthly", slots: "24 hourly; banked power covers at most 30% of discom drawal per hour", charges: "Standby; banking if you bank", lapse: "12% of APPC-RE" },
];

/** Bill against open access solar size, under both sets of rules, all else equal. Answers "should my plant be bigger or smaller now?". */
export function sizeSweep(i: Inputs, steps = 48) {
  const limit = 1.5 * i.contractDemandKva;                       // Reg. 4: open access RE up to 1.5 x contract demand (wind included)
  const room = Math.max(0, limit - i.oaWind.kw);
  const top = Math.max(room, i.oaSolar.kw, 100);
  const pts = [...Array(steps + 1).keys()].map((k) => {
    const kw = Math.round((top * k) / steps);
    const r = simulate({ ...i, oaSolar: { ...i.oaSolar, kw } });
    return { kw, old: r.old.cost.after, neu: r.neu.cost.after, oldLapsed: r.old.lapsed, neuLapsed: r.neu.lapsed, band: r.band.label };
  });
  const allowed = pts.filter((p) => p.kw <= room + 1e-6);
  const pick = (k: "old" | "neu") => (allowed.length ? allowed : pts).reduce((a, b) => (b[k] < a[k] - 1 ? b : a));
  return { pts, limit, room, bestOld: pick("old"), bestNew: pick("neu") };
}
