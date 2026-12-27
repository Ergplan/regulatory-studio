/**
 * Maharashtra RE transition simulator: one typical day, repeated for a month, settled under the
 * MERC (Distribution Open Access) Regulations, 2026 (banking: Reg. 21; energy-credit order: Reg. 15.13;
 * eligibility: Reg. 4; ESS mandate: Reg. 3.2). Every number is entered by the user; nothing is fetched.
 * Pure functions only, so the page can render the default case without JavaScript and tests can run it.
 */

export type Profile = number[]; // 24 values: kW for load, fraction of capacity (0-1) for generators

export interface TodBand { from: number; to: number; adj: number } // hours [from, to), Rs/kWh added to base
export interface Source { kw: number; profile: Profile; ppa: number; charges: number; loss: number } // loss in %

export interface Inputs {
  fy: number;                 // financial year starting April of this year (2026 = FY 2026-27)
  mayNotify: boolean;         // also apply changes the regulations say MERC "may" notify from that year
  days: number;
  contractDemandKva: number;
  load: Profile;              // kW, hour by hour
  baseRate: number;           // Rs/kWh, discom energy charge
  tod: TodBand[];
  rooftop: { kw: number; profile: Profile; cost: number };
  oaSolar: Source;
  oaWind: Source;
  bess: { kwh: number; kw: number; eff: number; monthlyCost: number }; // eff = round trip, %
  banking: { opt: boolean; fsc: number; fbc: number; vbc: number; appcRe: number };
}

export interface Band {
  key: string; label: string; settlement: "Annual" | "Monthly"; slots: [number, number][];
  fsc: boolean; bankCharges: boolean; cap30: boolean; lapseShare: number; note: string;
}

const HOURS = [...Array(24).keys()];
const r = (n: number, d = 0) => Math.round(n * 10 ** d) / 10 ** d;

const S4: [number, number][] = [[0, 6], [6, 9], [9, 17], [17, 24]];
const S8_3H: [number, number][] = [[0, 3], [3, 6], [6, 9], [9, 12], [12, 15], [15, 18], [18, 21], [21, 24]];
const S8: [number, number][] = [[0, 3], [3, 6], [6, 9], [9, 12], [12, 15], [15, 17], [17, 21], [21, 24]];
const S24: [number, number][] = HOURS.map((h) => [h, h + 1]);
const ONE: [number, number][] = [[0, 24]];

/** Banking band for a contracted RE capacity (kW, storage excluded), per the table in Reg. 21.3. */
export function bandFor(kw: number, fy: number, mayNotify: boolean): Band {
  if (kw <= 3) return { key: "le3", label: "Up to 3 kW", settlement: "Annual", slots: ONE, fsc: false, bankCharges: false, cap30: false, lapseShare: 1,
    note: "Annual settlement, no slots and no banking or standby charges; unused energy bought at APPC-RE." };
  if (kw < 10) {
    const later = mayNotify && fy >= 2035;
    return { key: "3to10", label: "3 kW to under 10 kW", settlement: "Monthly", slots: later ? S8 : ONE, fsc: later, bankCharges: later, cap30: false, lapseShare: 0.12,
      note: later ? "From 1 April 2035 MERC may notify 8 slots and the fixed standby charge (applied here because you chose to include such changes)."
        : "Monthly settlement with no slots and no fixed standby charge until 31 March 2035." };
  }
  if (kw < 100) {
    const eight = fy >= 2030;
    return { key: "10to100", label: "10 kW to under 100 kW", settlement: "Monthly", slots: eight ? S8_3H : S4, fsc: true, bankCharges: true, cap30: false, lapseShare: 0.12,
      note: eight ? "From 1 April 2030, 8 banking slots of three hours each." : "4 banking slots a day: 00-06, 06-09, 09-17, 17-24 (8 three-hour slots from 1 April 2030)." };
  }
  if (kw < 1000) {
    const hourly = mayNotify && fy >= 2035;
    return { key: "100to1000", label: "100 kW to under 1 MW", settlement: "Monthly", slots: hourly ? S24 : S8, fsc: true, bankCharges: true, cap30: false, lapseShare: 0.12,
      note: hourly ? "24 hourly slots, which MERC may notify from 1 April 2035." : "8 banking slots a day (24 hourly slots may be notified from 1 April 2035)." };
  }
  if (kw < 5000) {
    const hourly = mayNotify && fy >= 2030;
    return { key: "1to5mw", label: "1 MW to under 5 MW", settlement: "Monthly", slots: hourly ? S24 : S8, fsc: true, bankCharges: true, cap30: false, lapseShare: 0.12,
      note: hourly ? "24 hourly slots, which MERC may notify from 1 April 2030." : "8 banking slots a day (24 hourly slots may be notified from 1 April 2030)." };
  }
  return { key: "ge5mw", label: "5 MW and above", settlement: "Monthly", slots: S24, fsc: true, bankCharges: true, cap30: true, lapseShare: 0.12,
    note: "24 hourly slots; banked energy can offset at most 30% of discom consumption in each slot (96 slots may be notified from 1 April 2035)." };
}

export function gridRates(i: Inputs): number[] {
  return HOURS.map((h) => i.baseRate + i.tod.filter((b) => h >= b.from && h < b.to).reduce((s, b) => s + b.adj, 0));
}

export interface Hour {
  h: number; load: number; rate: number;
  rooftop: number; oa: number;          // generation used on site (rooftop) / delivered at the meter (OA), kWh in this hour
  toBattery: number; fromBattery: number;
  surplus: number; deficit: number;     // after storage, kWh per day
  fromBank: number; discom: number;     // deficit met from banked energy / bought from the discom, kWh per day (settlement view)
}
export interface SlotRow {
  label: string; hours: [number, number]; rate: number;
  consumption: number; surplus: number; deficit: number; same: number; cross: number; cap: number | null; discom: number;
}
export interface Check { ok: boolean | null; text: string; ref: string }
export interface Result {
  contractedRe: number; band: Band; hours: Hour[]; slots: SlotRow[];
  month: { load: number; rooftopGen: number; oaGen: number; oaDelivered: number; reDirect: number; banked: number; sameSlot: number; crossSlot: number; lapsed: number; discom: number; batteryOut: number };
  cost: { before: number; grid: number; rooftop: number; oa: number; bess: number; fsc: number; fbc: number; vbc: number; lapseCredit: number; after: number; saving: number; savingPct: number; lapseRate: number };
  reShare: number; checks: Check[];
}

/** Runs the month. Order within an hour: rooftop on site, then open access RE (Reg. 15.13 puts RE first), storage, then banking and the discom. */
export function simulate(i: Inputs): Result {
  const rate = gridRates(i);
  const contractedRe = i.rooftop.kw + i.oaSolar.kw + i.oaWind.kw;
  const band = bandFor(contractedRe, i.fy, i.mayNotify);
  const deliv = (s: Source, h: number) => s.kw * (s.profile[h] ?? 0) * (1 - s.loss / 100);

  // 1. Physical balance per hour, before storage.
  const base = HOURS.map((h) => {
    const load = Math.max(0, i.load[h] ?? 0);
    const rooftop = i.rooftop.kw * (i.rooftop.profile[h] ?? 0);
    const oa = deliv(i.oaSolar, h) + deliv(i.oaWind, h);
    return { h, load, rate: rate[h], rooftop, oa, net: load - rooftop - oa };
  });

  // 2. Behind-the-meter storage on a daily cycle: charge from surplus in time order, discharge into the
  //    deficit hours with the highest grid rate first. Steady state, so carry-over between days is ignored.
  const eff = Math.min(1, Math.max(0.5, i.bess.eff / 100));
  let stored = 0;
  const toBattery = HOURS.map(() => 0), fromBattery = HOURS.map(() => 0);
  if (i.bess.kwh > 0 && i.bess.kw > 0) {
    for (const b of base) if (b.net < 0) {
      const room = (i.bess.kwh - stored) / eff;
      const c = Math.max(0, Math.min(-b.net, i.bess.kw, room));
      toBattery[b.h] = c; stored += c * eff;
    }
    for (const b of [...base].filter((x) => x.net > 0).sort((a, c) => c.rate - a.rate)) {
      const d = Math.min(b.net, i.bess.kw, stored);
      fromBattery[b.h] = d; stored -= d;
    }
  }
  const hours: Hour[] = base.map((b) => ({
    h: b.h, load: b.load, rate: b.rate, rooftop: b.rooftop, oa: b.oa, toBattery: toBattery[b.h], fromBattery: fromBattery[b.h],
    surplus: Math.max(0, -b.net - toBattery[b.h]), deficit: Math.max(0, b.net - fromBattery[b.h]), fromBank: 0, discom: 0,
  }));

  // 3. Banking settlement for the month (Reg. 21.4): same slot across days first, then the other slots from the
  //    highest tariff slot down (variable banking charge), then what is left lapses (Reg. 21.5).
  const D = i.days;
  const banking = band.key === "le3" || i.banking.opt;
  const slotHours = (s: [number, number]) => hours.filter((x) => x.h >= s[0] && x.h < s[1]);
  const slots: SlotRow[] = band.slots.map((s) => {
    const hs = slotHours(s);
    const deficit = hs.reduce((t, x) => t + x.deficit, 0) * D;
    const surplus = hs.reduce((t, x) => t + x.surplus, 0) * D;
    const cap = band.cap30 ? 0.3 * deficit : null;
    const same = banking ? Math.min(surplus, deficit, cap ?? Infinity) : 0;
    return { label: `${String(s[0]).padStart(2, "0")}-${String(s[1]).padStart(2, "0")}`, hours: s, rate: hs.reduce((t, x) => t + x.rate, 0) / hs.length,
      consumption: hs.reduce((t, x) => t + x.load, 0) * D, surplus, deficit, same, cross: 0, cap, discom: 0 };
  });
  let pool = banking ? slots.reduce((t, s) => t + s.surplus - s.same, 0) : 0;
  for (const s of [...slots].sort((a, b) => b.rate - a.rate)) {
    const take = Math.max(0, Math.min(pool, s.deficit - s.same, (s.cap ?? Infinity) - s.same));
    s.cross = take; pool -= take;
  }
  for (const s of slots) s.discom = s.deficit - s.same - s.cross;
  const totalSurplus = slots.reduce((t, s) => t + s.surplus, 0);
  const lapsed = banking ? pool : totalSurplus;

  // 4. Money. Banked set-off inside a slot is spread over its hours in proportion to their deficit.
  let grid = 0;
  for (const s of slots) {
    const hs = slotHours(s.hours);
    const def = hs.reduce((t, x) => t + x.deficit, 0);
    for (const x of hs) {
      x.fromBank = def > 0 ? ((s.same + s.cross) / D) * (x.deficit / def) : 0;
      x.discom = x.deficit - x.fromBank;
      grid += x.discom * D * x.rate;
    }
  }
  const genAt = (s: Source) => s.kw * s.profile.reduce((t, v) => t + v, 0) * D;
  const oaGen = genAt(i.oaSolar) + genAt(i.oaWind);
  const oaDelivered = hours.reduce((t, x) => t + x.oa, 0) * D;
  const rooftopGen = hours.reduce((t, x) => t + x.rooftop, 0) * D;
  const lapseRate = (band.key === "le3" ? 1 : 0.12) * i.banking.appcRe;
  const fsc = band.fsc ? i.banking.fsc * contractedRe : 0;
  const fbc = band.bankCharges && i.banking.opt ? i.banking.fbc * contractedRe : 0;
  const crossSlot = slots.reduce((t, s) => t + s.cross, 0);
  const vbc = band.bankCharges && i.banking.opt ? i.banking.vbc * crossSlot : 0;
  const cost = {
    before: hours.reduce((t, x) => t + x.load * x.rate, 0) * D,
    grid,
    rooftop: rooftopGen * i.rooftop.cost,
    oa: genAt(i.oaSolar) * i.oaSolar.ppa + genAt(i.oaWind) * i.oaWind.ppa
      + HOURS.reduce((t, h) => t + deliv(i.oaSolar, h) * i.oaSolar.charges + deliv(i.oaWind, h) * i.oaWind.charges, 0) * D,
    bess: i.bess.kwh > 0 ? i.bess.monthlyCost : 0,
    fsc, fbc, vbc, lapseCredit: lapsed * lapseRate, after: 0, saving: 0, savingPct: 0, lapseRate,
  };
  cost.after = cost.grid + cost.rooftop + cost.oa + cost.bess + cost.fsc + cost.fbc + cost.vbc - cost.lapseCredit;
  cost.saving = cost.before - cost.after;
  cost.savingPct = cost.before > 0 ? (100 * cost.saving) / cost.before : 0;

  const load = hours.reduce((t, x) => t + x.load, 0) * D;
  const sameSlot = slots.reduce((t, s) => t + s.same, 0);
  const discom = slots.reduce((t, s) => t + s.discom, 0);
  const batteryOut = hours.reduce((t, x) => t + x.fromBattery, 0) * D;
  const reDirect = load - hours.reduce((t, x) => t + x.deficit, 0) * D - batteryOut; // RE used in the same hour
  const month = { load, rooftopGen, oaGen, oaDelivered, reDirect, banked: totalSurplus, sameSlot, crossSlot, lapsed, discom, batteryOut };

  return { contractedRe, band, hours, slots, month, cost, reShare: load > 0 ? (100 * (load - discom)) / load : 0, checks: checks(i, contractedRe) };
}

function checks(i: Inputs, contractedRe: number): Check[] {
  const oa = i.oaSolar.kw + i.oaWind.kw;
  const out: Check[] = [];
  if (oa > 0) {
    out.push({ ok: i.contractDemandKva >= 100, ref: "Reg. 4",
      text: `Green energy open access needs a contract demand of 100 kW or more (connections in the same MSEDCL circle may be added together); yours is ${r(i.contractDemandKva)} kVA.` });
    out.push({ ok: oa <= 1.5 * i.contractDemandKva, ref: "Reg. 4",
      text: `Open access RE capacity may be up to 1.5 times contract demand (${r(1.5 * i.contractDemandKva)} here); you entered ${r(oa)} kW.` });
    for (const [name, s] of [["solar", i.oaSolar], ["wind", i.oaWind]] as const) {
      if (s.kw >= 500 && s.kw < 5000) {
        const late = i.fy >= 2030;
        out.push({ ok: null, ref: "Reg. 3.2",
          text: `A new ${r(s.kw)} kW ${name} plant on the distribution network must carry storage: ${late ? `${r(s.kw * 0.5)} kW for 4 h or ${r(s.kw * 0.25)} kW for 8 h` : `${r(s.kw * 0.5)} kW for 2 h or ${r(s.kw * 0.25)} kW for 4 h`} (connectivity applied for ${late ? "after" : "by"} 31 March 2030). That storage sits at the plant and is not modelled here.` });
      }
    }
    if (oa > 5000) out.push({ ok: null, ref: "Reg. 15", text: "Partial open access above 5 MW: day-ahead schedules on the discom portal; after the first year, Rs 10/kW a day (up to Rs 50,000 a month) for missing them." });
    out.push({ ok: null, ref: "Reg. 3", text: "Connectivity is granted as Solar Hour Access (06:00-18:00), Non-Solar Hour Access or both; Non-Solar access needs the storage-mandate energy injected outside solar hours." });
  }
  if (contractedRe > 0 && !i.banking.opt && contractedRe > 3)
    out.push({ ok: null, ref: "Reg. 21.6", text: "Not opting for banking: the fixed standby charge still applies on contracted RE capacity, and surplus is treated as lapsed in this model." });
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
