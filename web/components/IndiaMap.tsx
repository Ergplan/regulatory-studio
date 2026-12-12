import dots from "@/lib/india-dots.json";

/** Where each commission sits: the state whose dots light up (in the map's own units; India spans 0..612 by 0..696).
 *  A joint commission lights the state it is best known by. Cards are placed separately (cardLayout). */
export const GEO: Record<string, { state: string; place: string; national?: boolean }> = {
  cerc: { state: "dl", place: "All India", national: true },
  aptel: { state: "dl", place: "Appeals", national: true },
  aperc: { state: "ap", place: "Andhra Pradesh" }, apserc: { state: "ar", place: "Arunachal Pradesh" },
  aerc: { state: "as", place: "Assam" }, berc: { state: "br", place: "Bihar" }, cserc: { state: "ct", place: "Chhattisgarh" },
  derc: { state: "dl", place: "Delhi" }, jercuts: { state: "ga", place: "Goa & Union Territories" },
  gerc: { state: "gj", place: "Gujarat" }, herc: { state: "hr", place: "Haryana" }, hperc: { state: "hp", place: "Himachal Pradesh" },
  jkerc: { state: "jk", place: "Jammu & Kashmir, Ladakh" }, jserc: { state: "jh", place: "Jharkhand" },
  kerc: { state: "ka", place: "Karnataka" }, kserc: { state: "kl", place: "Kerala" }, mperc: { state: "mp", place: "Madhya Pradesh" },
  merc: { state: "mh", place: "Maharashtra" }, jercmm: { state: "mz", place: "Manipur & Mizoram" },
  mserc: { state: "ml", place: "Meghalaya" }, nerc: { state: "nl", place: "Nagaland" }, oerc: { state: "or", place: "Odisha" },
  pserc: { state: "pb", place: "Punjab" }, rerc: { state: "rj", place: "Rajasthan" }, sserc: { state: "sk", place: "Sikkim" },
  tnerc: { state: "tn", place: "Tamil Nadu" }, tgerc: { state: "tg", place: "Telangana" }, terc: { state: "tr", place: "Tripura" },
  uperc: { state: "up", place: "Uttar Pradesh" }, uerc: { state: "ut", place: "Uttarakhand" }, wberc: { state: "wb", place: "West Bengal" },
};

export type Card = { card: [number, number]; side: "left" | "right" };
const ROWS = [110, 280, 450, 620];     // two tidy columns of four labels, each at the height of its opposite number

/** Cards for at most eight commissions around the map: the two national bodies at the top, then the state commissions
 *  given (most published first), each on the side of the map its state is on, in north-to-south order. */
export function cardLayout(states: string[]): Record<string, Card> {
  const out: Record<string, Card> = {};
  const nat = ["cerc", "aptel"].filter((k) => states.includes(k));
  const rest = states.filter((k) => !nat.includes(k) && GEO[k]).slice(0, 8 - nat.length);
  const sides: Record<"left" | "right", string[]> = { left: nat.includes("cerc") ? ["cerc"] : [], right: nat.includes("aptel") ? ["aptel"] : [] };
  for (const k of rest.sort((a, b) => STATES[GEO[a].state].c[0] - STATES[GEO[b].state].c[0])) {
    const west = STATES[GEO[k].state].c[0] < 306;
    const pick = (west ? "left" : "right") as "left" | "right", other = pick === "left" ? "right" : "left";
    (sides[pick].length < 4 ? sides[pick] : sides[other]).push(k);
  }
  for (const side of ["left", "right"] as const) {
    const [first, ...others] = sides[side];
    const ordered = first && GEO[first].national ? [first, ...others.sort((a, b) => STATES[GEO[a].state].c[1] - STATES[GEO[b].state].c[1])]
      : sides[side].sort((a, b) => STATES[GEO[a].state].c[1] - STATES[GEO[b].state].c[1]);
    ordered.forEach((k, i) => { out[k] = { card: [side === "left" ? -70 : 682, ROWS[i]], side }; });
  }
  return out;
}

export const VB = { x: -470, y: -20, w: 1552, h: 736 };
const STATES = dots.states as Record<string, { d: string; c: number[]; n: number }>;
export const centre = (code: string) => STATES[GEO[code].state].c as [number, number];

/** CSS that ties the commission in view to its state's dots, its marker, its card and its label. */
export function geoCss(): string {
  return Object.entries(GEO).map(([k, g]) => [
    `.cover:not(.in-story) .st-${g.state}{stroke:var(--dot-lit);stroke-width:4}`,
    `.cover.seen-${k} .st-${g.state}{stroke:var(--dot-seen);stroke-width:4}`,
    g.national ? `.cover[data-active="${k}"] .st{stroke:var(--dot-wash)}` : "",
    `.cover[data-active="${k}"] .st-${g.state}{stroke:var(--power);stroke-width:5.4}`,
    `.cover[data-active="${k}"] .mk-${k}{opacity:1}`,
    `.cover[data-active="${k}"] .ln-${k}{stroke:var(--power);opacity:.9}`,
    `.cover[data-active="${k}"] .cc-${k}{opacity:1;background:var(--green-glass);border-color:var(--power);color:#fff}`,
    `.cover[data-active="${k}"] .now-${k}{display:inline-flex}`,
  ].join("")).join("");
}

/** India drawn as small dots, one path per state so a state can light up. Decorative: every commission is also a text link. */
export default function IndiaMap() {
  return (
    <svg className="india" viewBox={dots.viewBox} role="img" aria-label="Dotted map of India showing the states whose electricity commissions are covered">
      {Object.entries(STATES).map(([id, s]) => <path key={id} className={`st st-${id}`} d={s.d} />)}
      {Object.keys(GEO).map((k) => { const [x, y] = centre(k); return (
        <g key={k} className={`mk mk-${k}`}><circle cx={x} cy={y} r="8" className="mk-dot" /><circle cx={x} cy={y} r="8" className="mk-ring" /></g>); })}
    </svg>
  );
}

export function LeaderLines({ cards }: { cards: Record<string, Card> }) {
  return (
    <svg className="leaders" viewBox={`${VB.x} ${VB.y} ${VB.w} ${VB.h}`} aria-hidden="true" focusable="false">
      {Object.entries(cards).map(([k, g]) => { const [x, y] = centre(k); const [cx, cy] = g.card;
        const bend = g.side === "left" ? cx + 70 : cx - 70;
        return <path key={k} className={`ln ln-${k}`} d={`M${cx} ${cy}H${bend}L${x} ${y}`} />; })}
    </svg>
  );
}
