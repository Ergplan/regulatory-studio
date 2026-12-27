import { weeks } from "@/lib/archive";
import type { MetadataRoute } from "next";
import { GROUPS, SITE_URL, actSections, clauses, consultations, digests, orders, regulations, site } from "@/lib/data";

export default function sitemap(): MetadataRoute.Sitemap {
  const at = (p: string, lastModified?: string | null): MetadataRoute.Sitemap[number] =>
    ({ url: SITE_URL + p, lastModified: lastModified ? lastModified.replace(" ", "T") + (lastModified.length <= 19 ? "Z" : "") : undefined });
  return [
    at("/"), at("/orders"), at("/regulations"), at("/digest"), at("/consultations"), at("/impact"), ...GROUPS.map(([g]) => at(`/impact/${g}`)), at("/search"), at("/about"),
    ...Object.keys(site.commissions).map((c) => at(`/commissions/${c}`)),
    ...Object.keys(site.topics).map((t) => at(`/topics/${t}`)),
    ...orders.filter((o) => !o.sample).map((o) => at(o.path, o.revised_at ?? o.approved_at ?? o.date)),
    ...regulations.filter((r) => !r.sample).map((r) => at(r.path)),
    ...clauses.filter((c) => !regulations.find((r) => r.id === c.regulation_id)?.sample).map((c) => at(c.path)),
    ...actSections.map((a) => at(`/act/${a.id}`)),
    ...digests.map((d) => at(d.path, d.approved_at ?? d.to)),
    at("/archive"), at("/tools/maharashtra-re"), ...weeks.map((w) => at(w.path, w.to)),
    ...consultations.filter((c) => !c.sample).map((c) => at(c.path, c.approved_at ?? c.issued)),
  ];
}
