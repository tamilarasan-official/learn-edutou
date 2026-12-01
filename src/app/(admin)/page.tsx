"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errorText, SITE_URL } from "@/lib/api";
import { PageHeader, useAdmin } from "@/components/AdminShell";
import { Badge, Card, cx, Notice, Spinner } from "@/components/ui";

/* ------------------------------------------------------------------ types */

type Range = "today" | "24h" | "7d" | "30d" | "90d" | "all";
type Pay = "paid" | "inCheckout" | "unpaid" | "failed" | "refunded" | "free";

interface Counts { total: number; paid: number; inCheckout: number; unpaid: number; failed: number; refunded: number; free: number; revenue: number }
interface Point { bucket: string; total: number; paid: number; unpaid: number; free: number; revenue: number }
interface Ranked { label: string; count: number }
interface ProgrammeRow extends Counts {
  key: string;
  title: string;
  programme: { id: string; status: string; title: string; open: boolean; reason: string | null; filled: number; seats: number | null } | null;
}
interface Delivery { sent: number; pending: number; failed: number }
interface Recent { id: string; name: string; programme_title: string; city: string; status: string; amount: string | null; currency: string | null; created_at: string; pay: Pay }
interface Dashboard {
  range: Range;
  bucket: "hour" | "day" | "week";
  generatedAt: string;
  totals: Counts;
  previous: Counts | null;
  last24h: Counts;
  today: Counts;
  currencies: { currency: string; paid: number; amount: number }[];
  statuses: Record<"new" | "contacted" | "enrolled" | "not_interested", number>;
  series: Point[];
  programmes: ProgrammeRow[];
  sources: Ranked[];
  mediums: Ranked[];
  campaigns: Ranked[];
  cities: Ranked[];
  professions: Ranked[];
  hourly: number[];
  delivery: { confirmation: Delivery; team: Delivery; whatsapp: Delivery & { skipped: number } };
  recent: Recent[];
  programmeOptions: { slug: string; title: string; status: string }[];
}

/* -------------------------------------------------------------- constants */

const RANGES: { id: Range; label: string; prev: string }[] = [
  { id: "today", label: "Today", prev: "yesterday at this time" },
  { id: "24h", label: "24 hours", prev: "the 24 hours before" },
  { id: "7d", label: "7 days", prev: "the 7 days before" },
  { id: "30d", label: "30 days", prev: "the 30 days before" },
  { id: "90d", label: "90 days", prev: "the 90 days before" },
  { id: "all", label: "All time", prev: "" },
];

const PAY: Record<Pay, { label: string; color: string; tone: "green" | "amber" | "red" | "blue" | "neutral"; hint: string }> = {
  paid: { label: "Paid", color: "#16a34a", tone: "green", hint: "Payment received" },
  inCheckout: { label: "In checkout", color: "#f59e0b", tone: "amber", hint: "Opened Razorpay in the last 30 min" },
  unpaid: { label: "Not paid", color: "#f97316", tone: "amber", hint: "Started but did not pay" },
  failed: { label: "Failed", color: "#dc2626", tone: "red", hint: "Razorpay reported a failure" },
  refunded: { label: "Refunded", color: "#a3a3a3", tone: "neutral", hint: "Money returned" },
  free: { label: "Free", color: "#3b82f6", tone: "blue", hint: "No payment needed" },
};
const PAY_ORDER: Pay[] = ["paid", "inCheckout", "unpaid", "failed", "refunded", "free"];

const LEAD: { key: keyof Dashboard["statuses"]; label: string; color: string }[] = [
  { key: "new", label: "New", color: "#ff5e00" },
  { key: "contacted", label: "Contacted", color: "#3b82f6" },
  { key: "enrolled", label: "Enrolled", color: "#16a34a" },
  { key: "not_interested", label: "Not interested", color: "#a3a3a3" },
];

const STORE_KEY = "edutou-dashboard";

function readSaved(): { range: Range; programme: string } {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}");
    return { range: RANGES.some((r) => r.id === v.range) ? v.range : "7d", programme: typeof v.programme === "string" ? v.programme : "" };
  } catch {
    return { range: "7d", programme: "" };
  }
}

/* ---------------------------------------------------------------- helpers */

const n = (v: number | null | undefined) => (v ?? 0).toLocaleString("en-IN");
const inr = (v: number) => `₹${v.toLocaleString("en-IN", { maximumFractionDigits: v % 1 ? 2 : 0 })}`;
const money = (amount: number, currency: string) =>
  currency === "INR" ? inr(amount) : `${currency} ${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-01T14:00" (already IST) -> "2 PM" / "1 Dec" / "w/c 1 Dec" */
function bucketLabel(b: string, kind: Dashboard["bucket"], long = false) {
  const [date, time] = b.split("T");
  const [, m, d] = date.split("-").map(Number);
  const day = `${d} ${MONTHS[m - 1]}`;
  if (kind === "hour") {
    const h = Number(time.slice(0, 2));
    const hh = `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
    return long ? `${day}, ${hh}` : hh;
  }
  return kind === "week" ? `${long ? "Week of " : "w/c "}${day}` : day;
}

const hourName = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;

function ago(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** Change vs the previous window: "+40%", "new", or null when nothing to compare. */
function delta(now: number, before: number | undefined) {
  if (before == null) return null;
  if (before === 0) return now > 0 ? { text: "new", up: true } : null;
  const d = Math.round(((now - before) / before) * 100);
  return { text: `${d > 0 ? "+" : ""}${d}%`, up: d >= 0 };
}

/* -------------------------------------------------------------- page */

export default function DashboardPage() {
  const { user } = useAdmin();
  // The last chosen period and programme on this browser. (Admin pages render
  // only in the browser, after the session check, so localStorage is available.)
  const [saved] = useState(readSaved);
  const [range, setRange] = useState<Range>(saved.range);
  const [programme, setProgramme] = useState(saved.programme);
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ range, programme }));
    } catch {}
  }, [range, programme]);

  const load = useCallback(() => {
    setLoading(true);
    const q = new URLSearchParams({ range });
    if (programme) q.set("programme", programme);
    api<{ data: Dashboard }>(`/api/cms/admin/dashboard?${q}`)
      .then((r) => {
        setData(r.data);
        setError("");
      })
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
  }, [range, programme]);

  // Load now, then every minute.
  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);

  const rangeInfo = RANGES.find((r) => r.id === range)!;

  return (
    <>
      <PageHeader
        title={`Welcome${user.full_name ? `, ${user.full_name.split(" ")[0]}` : ""}`}
        description={
          <>
            Registrations and payments from{" "}
            <a href={SITE_URL} target="_blank" rel="noreferrer" className="underline">{SITE_URL.replace(/^https?:\/\//, "")}</a>. Times are IST.
          </>
        }
        actions={<Link href="/programmes/new" className="rounded-lg bg-[#ff5e00] px-4 py-2 text-sm font-medium text-white hover:bg-[#e65400]">+ New programme</Link>}
      />

      {/* Filters */}
      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex max-w-full overflow-x-auto rounded-lg border border-neutral-200 bg-white p-1 shadow-sm" role="tablist" aria-label="Period">
          {RANGES.map((r) => (
            <button
              key={r.id}
              role="tab"
              aria-selected={range === r.id}
              onClick={() => setRange(r.id)}
              className={cx(
                "shrink-0 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                range === r.id ? "bg-neutral-900 text-white" : "text-neutral-600 hover:bg-neutral-100"
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <select
            value={programme}
            onChange={(e) => setProgramme(e.target.value)}
            aria-label="Programme"
            className="min-w-0 flex-1 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm shadow-sm lg:w-72 lg:flex-none"
          >
            <option value="">All programmes</option>
            {(data?.programmeOptions ?? []).map((p) => (
              <option key={p.slug} value={p.slug}>
                {p.title}
                {p.status !== "published" ? ` (${p.status})` : ""}
              </option>
            ))}
            <option value="general">General enquiries</option>
          </select>
          <button
            onClick={load}
            disabled={loading}
            className="shrink-0 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-700 shadow-sm hover:border-[#ff5e00] disabled:opacity-50"
            title={data ? `Updated ${new Date(data.generatedAt).toLocaleTimeString()}` : undefined}
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      {!data ? (
        !error && <Spinner />
      ) : (
        <div className={cx("space-y-6 transition-opacity", loading && "opacity-70")}>
          <Kpis d={data} prevLabel={rangeInfo.prev} />

          <div className="grid gap-6 xl:grid-cols-3">
            <Card
              title="Registrations over time"
              description={data.bucket === "hour" ? "Per hour" : data.bucket === "week" ? "Per week" : "Per day"}
              className="xl:col-span-2"
            >
              <TimeChart points={data.series} bucket={data.bucket} />
            </Card>
            <Card title="Payment status" description="Every registration in the period">
              <PaymentBreakdown c={data.totals} currencies={data.currencies} />
            </Card>
          </div>

          <ProgrammesTable rows={data.programmes} />

          <div className="grid gap-6 lg:grid-cols-2 xl:grid-cols-3">
            <Card title="Follow-up status" description="Set on each enrolment">
              <LeadFunnel s={data.statuses} />
            </Card>
            <Card title="Where they came from" description="utm_source on the enrol link">
              <BarList items={data.sources} empty="No registrations yet." />
              {data.campaigns.length > 0 && (
                <>
                  <p className="pt-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">Campaigns</p>
                  <BarList items={data.campaigns} />
                </>
              )}
            </Card>
            <Card title="Busiest hours" description="When people register (IST)">
              <HourChart hours={data.hourly} />
            </Card>
            <Card title="Top cities">
              <BarList items={data.cities} empty="No registrations yet." />
            </Card>
            <Card title="Profession">
              <BarList items={data.professions} empty="No registrations yet." />
            </Card>
            <Card title="Messages sent" description="For registrations in the period">
              <DeliveryHealth d={data.delivery} />
            </Card>
          </div>

          <RecentList rows={data.recent} />
        </div>
      )}
    </>
  );
}

/* ----------------------------------------------------------------- KPIs */

function Kpis({ d, prevLabel }: { d: Dashboard; prevLabel: string }) {
  const t = d.totals;
  const notPaid = t.unpaid + t.failed;
  const startedOnline = t.paid + t.inCheckout + t.unpaid + t.failed + t.refunded;
  const inrRevenue = d.currencies.find((c) => c.currency === "INR")?.amount ?? 0;
  const others = d.currencies.filter((c) => c.currency !== "INR");
  const p = d.previous;

  const tiles: { label: string; value: string; sub?: string; change?: ReturnType<typeof delta>; accent?: string; href?: string }[] = [
    {
      label: "Registrations",
      value: n(t.total),
      sub: d.range === "24h" ? `${n(d.today.total)} today` : `${n(d.last24h.total)} in the last 24 h`,
      change: delta(t.total, p?.total),
      href: "/enrolments",
    },
    { label: "Paid", value: n(t.paid), sub: startedOnline ? `${pct(t.paid, startedOnline)}% of online payments started` : "No online payments yet", change: delta(t.paid, p?.paid), accent: PAY.paid.color },
    {
      label: "Revenue",
      value: inr(inrRevenue),
      sub: others.length ? `+ ${others.map((c) => money(c.amount, c.currency)).join(", ")}` : t.paid ? `Avg ${inr(Math.round(inrRevenue / Math.max(1, t.paid)))} per paid seat` : "Collected online",
      change: delta(t.revenue, p?.revenue),
      accent: PAY.paid.color,
    },
    {
      label: "Not paid",
      value: n(notPaid),
      sub: `${n(t.unpaid)} left checkout · ${n(t.failed)} failed${t.inCheckout ? ` · ${n(t.inCheckout)} paying now` : ""}`,
      accent: notPaid ? PAY.unpaid.color : undefined,
    },
    { label: "Free registrations", value: n(t.free), sub: "No payment needed", accent: PAY.free.color },
    { label: "Last 24 hours", value: n(d.last24h.total), sub: `${n(d.last24h.paid)} paid · ${inr(d.last24h.revenue)}`, accent: "#ff5e00" },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {tiles.map((k) => {
        const body = (
          <>
            <div className="flex items-center gap-2">
              {k.accent && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: k.accent }} />}
              <p className="truncate text-sm text-neutral-500">{k.label}</p>
            </div>
            <p className="mt-1.5 text-2xl font-bold tabular-nums sm:text-3xl">{k.value}</p>
            {k.change && (
              <p className={cx("mt-1 text-xs font-medium", k.change.up ? "text-green-700" : "text-red-600")} title={prevLabel ? `vs ${prevLabel}` : undefined}>
                {k.change.up ? "▲" : "▼"} {k.change.text} <span className="font-normal text-neutral-400">vs {prevLabel}</span>
              </p>
            )}
            {k.sub && <p className="mt-1 text-xs leading-snug text-neutral-500">{k.sub}</p>}
          </>
        );
        const cls = "block rounded-xl border border-neutral-200 bg-white p-4 shadow-sm";
        return k.href ? (
          <Link key={k.label} href={k.href} className={cx(cls, "hover:border-[#ff5e00]")}>{body}</Link>
        ) : (
          <div key={k.label} className={cls}>{body}</div>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------- time chart */

function TimeChart({ points, bucket }: { points: Point[]; bucket: Dashboard["bucket"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...points.map((p) => p.total));
  const total = points.reduce((a, p) => a + p.total, 0);
  // Nice y-axis: 0, half, max rounded up.
  const top = max <= 4 ? max : Math.ceil(max / 2) * 2;
  const labelEvery = Math.max(1, Math.ceil(points.length / 8));
  const labelEveryPhone = Math.max(1, Math.ceil(points.length / 4));
  const shown = hover != null ? points[hover] : null;

  if (total === 0) return <p className="py-16 text-center text-sm text-neutral-500">No registrations in this period.</p>;

  return (
    <div>
      <div className="mb-3 flex min-h-[40px] flex-wrap items-end justify-between gap-2 text-sm">
        {shown ? (
          <div>
            <p className="font-semibold">{bucketLabel(shown.bucket, bucket, true)}</p>
            <p className="text-neutral-600">
              {n(shown.total)} registered · <span className="text-green-700">{n(shown.paid)} paid</span> · <span className="text-orange-600">{n(shown.unpaid)} not paid</span>
              {shown.free > 0 && <> · <span className="text-blue-600">{n(shown.free)} free</span></>}
              {shown.revenue > 0 && <> · {inr(shown.revenue)}</>}
            </p>
          </div>
        ) : (
          <p className="text-neutral-500">Hover or tap a bar for details.</p>
        )}
        <div className="flex gap-3 text-xs text-neutral-600">
          <Legend color={PAY.paid.color} label="Paid" />
          <Legend color={PAY.unpaid.color} label="Not paid" />
          <Legend color={PAY.free.color} label="Free" />
        </div>
      </div>
      <div className="flex gap-2">
        <div className="flex h-48 flex-col justify-between pb-0 text-right text-[11px] tabular-nums text-neutral-400">
          <span>{top}</span>
          <span>{top > 1 ? Math.round(top / 2) : ""}</span>
          <span>0</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative flex h-48 items-end gap-[2px] border-b border-l border-neutral-200" onMouseLeave={() => setHover(null)}>
            <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-neutral-100" />
            <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-neutral-100" />
            {points.map((p, i) => {
              const h = (v: number) => `${(v / top) * 100}%`;
              return (
                <button
                  key={p.bucket}
                  type="button"
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onClick={() => setHover(i)}
                  aria-label={`${bucketLabel(p.bucket, bucket, true)}: ${p.total} registrations, ${p.paid} paid`}
                  className={cx("relative flex h-full flex-1 flex-col justify-end rounded-t-sm outline-none", hover === i ? "bg-neutral-100" : "hover:bg-neutral-50")}
                >
                  <span className="block w-full" style={{ height: h(p.free), background: PAY.free.color }} />
                  <span className="block w-full" style={{ height: h(p.unpaid), background: PAY.unpaid.color }} />
                  <span className="block w-full rounded-b-none" style={{ height: h(p.paid), background: PAY.paid.color }} />
                </button>
              );
            })}
          </div>
          {/* Fewer date labels on phones so they never overlap. */}
          {[
            { every: labelEveryPhone, cls: "flex sm:hidden" },
            { every: labelEvery, cls: "hidden sm:flex" },
          ].map((row) => (
            <div key={row.cls} className={cx("mt-1 gap-[2px] text-[11px] text-neutral-400", row.cls)}>
              {points.map((p, i) => (
                <span key={p.bucket} className="flex-1 overflow-visible whitespace-nowrap text-center">
                  {i % row.every === 0 ? bucketLabel(p.bucket, bucket) : ""}
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} />
      {label}
    </span>
  );
}

/* ------------------------------------------------------ payment status */

function PaymentBreakdown({ c, currencies }: { c: Counts; currencies: Dashboard["currencies"] }) {
  const items = PAY_ORDER.map((k) => ({ k, v: c[k] })).filter((x) => x.v > 0);
  if (c.total === 0) return <p className="py-10 text-center text-sm text-neutral-500">No registrations in this period.</p>;
  return (
    <div className="space-y-4">
      <div className="flex h-3 overflow-hidden rounded-full bg-neutral-100">
        {items.map(({ k, v }) => (
          <span key={k} style={{ width: `${(v / c.total) * 100}%`, background: PAY[k].color }} title={`${PAY[k].label}: ${v}`} />
        ))}
      </div>
      <ul className="space-y-2.5">
        {PAY_ORDER.map((k) => (
          <li key={k} className={cx("flex items-center justify-between gap-3 text-sm", c[k] === 0 && "opacity-45")}>
            <span className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: PAY[k].color }} />
              <span className="whitespace-nowrap font-medium">{PAY[k].label}</span>
              <span className="hidden truncate text-xs text-neutral-400 sm:inline">{PAY[k].hint}</span>
            </span>
            <span className="shrink-0 tabular-nums">
              {n(c[k])} <span className="text-xs text-neutral-400">{pct(c[k], c.total)}%</span>
            </span>
          </li>
        ))}
      </ul>
      {currencies.length > 0 && (
        <div className="border-t border-neutral-100 pt-3 text-sm">
          {currencies.map((x) => (
            <p key={x.currency} className="flex justify-between">
              <span className="text-neutral-500">Collected ({x.paid} paid)</span>
              <span className="font-semibold tabular-nums">{money(x.amount, x.currency)}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/* --------------------------------------------------------- programmes */

function ProgrammesTable({ rows }: { rows: ProgrammeRow[] }) {
  const [sort, setSort] = useState<"total" | "paid" | "revenue">("total");
  const sorted = useMemo(() => [...rows].sort((a, b) => b[sort] - a[sort] || a.title.localeCompare(b.title)), [rows, sort]);
  return (
    <Card
      title="By programme"
      description="Registrations in the period · seats are live"
      actions={
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="rounded-lg border border-neutral-200 bg-white px-2 py-1 text-sm" aria-label="Sort by">
          <option value="total">Most registrations</option>
          <option value="paid">Most paid</option>
          <option value="revenue">Most revenue</option>
        </select>
      }
    >
      {sorted.length === 0 ? (
        <p className="text-sm text-neutral-500">No programmes yet.</p>
      ) : (
        <div className="-mx-5 overflow-x-auto px-5">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-neutral-200 text-left text-xs uppercase tracking-wide text-neutral-400">
                <th className="py-2 pr-3 font-semibold">Programme</th>
                <th className="px-3 py-2 text-right font-semibold">Registered</th>
                <th className="px-3 py-2 text-right font-semibold">Paid</th>
                <th className="px-3 py-2 text-right font-semibold">Not paid</th>
                <th className="px-3 py-2 text-right font-semibold">Free</th>
                <th className="px-3 py-2 text-right font-semibold">Revenue</th>
                <th className="py-2 pl-3 font-semibold">Seats</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {sorted.map((r) => {
                const m = r.programme;
                const notPaid = r.unpaid + r.failed + r.inCheckout;
                return (
                  <tr key={r.key} className="align-middle">
                    <td className="max-w-[280px] py-2.5 pr-3">
                      {m ? (
                        <Link href={`/programmes/${m.id}`} className="block truncate font-medium hover:text-[#c74a00]">{r.title}</Link>
                      ) : (
                        <span className="block truncate font-medium">{r.key === "general" ? "General enquiries" : r.title}</span>
                      )}
                      {m && (
                        <span className="mt-0.5 inline-block">
                          {m.status !== "published" ? <Badge tone="neutral">{m.status}</Badge> : m.open ? <Badge tone="green">Open</Badge> : <Badge tone="red">Closed</Badge>}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{n(r.total)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-green-700">{n(r.paid)}</td>
                    <td className={cx("px-3 py-2.5 text-right tabular-nums", notPaid ? "text-orange-600" : "text-neutral-400")}>{n(notPaid)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-neutral-600">{n(r.free)}</td>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums">{r.revenue ? inr(r.revenue) : "—"}</td>
                    <td className="w-44 py-2.5 pl-3">
                      {m?.seats ? (
                        <div>
                          <div className="flex justify-between text-xs tabular-nums text-neutral-500">
                            <span>{n(m.filled)} / {n(m.seats)}</span>
                            <span>{Math.max(0, m.seats - m.filled)} left</span>
                          </div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-neutral-100">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${Math.min(100, pct(m.filled, m.seats))}%`, background: m.filled >= m.seats ? "#dc2626" : pct(m.filled, m.seats) >= 80 ? "#f59e0b" : "#16a34a" }}
                            />
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-neutral-400">{m ? `${n(m.filled)} registered · no limit` : "—"}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/* --------------------------------------------------------- small cards */

function LeadFunnel({ s }: { s: Dashboard["statuses"] }) {
  const total = LEAD.reduce((a, l) => a + s[l.key], 0);
  return (
    <div className="space-y-3">
      {LEAD.map((l) => (
        <Link key={l.key} href="/enrolments" className="block rounded-md hover:bg-neutral-50">
          <div className="flex justify-between text-sm">
            <span className="font-medium">{l.label}</span>
            <span className="tabular-nums">
              {n(s[l.key])} <span className="text-xs text-neutral-400">{pct(s[l.key], total)}%</span>
            </span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-neutral-100">
            <div className="h-full rounded-full" style={{ width: `${pct(s[l.key], total)}%`, background: l.color }} />
          </div>
        </Link>
      ))}
      {s.new > 0 && <p className="text-xs text-neutral-500">{n(s.new)} still waiting for a first call.</p>}
    </div>
  );
}

function BarList({ items, empty }: { items: Ranked[]; empty?: string }) {
  if (items.length === 0) return empty ? <p className="text-sm text-neutral-500">{empty}</p> : null;
  const max = Math.max(...items.map((i) => i.count));
  return (
    <ul className="space-y-1.5">
      {items.map((i) => (
        <li key={i.label} className="relative overflow-hidden rounded-md px-2 py-1.5 text-sm">
          <span className="absolute inset-y-0 left-0 rounded-md bg-[#ff5e00]/10" style={{ width: `${(i.count / max) * 100}%` }} />
          <span className="relative flex justify-between gap-3">
            <span className="truncate">{i.label}</span>
            <span className="shrink-0 font-medium tabular-nums">{n(i.count)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function HourChart({ hours }: { hours: number[] }) {
  const max = Math.max(1, ...hours);
  const total = hours.reduce((a, b) => a + b, 0);
  if (total === 0) return <p className="text-sm text-neutral-500">No registrations yet.</p>;
  const best = hours.indexOf(Math.max(...hours));
  return (
    <div>
      <div className="flex h-28 items-end gap-[2px]">
        {hours.map((c, h) => (
          <div
            key={h}
            className="flex-1 rounded-t-sm"
            style={{ height: `${Math.max(c ? 6 : 2, (c / max) * 100)}%`, background: h === best ? "#ff5e00" : c ? "#fdba74" : "#f5f5f5" }}
            title={`${hourName(h)}: ${c}`}
          />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-neutral-400">
        <span>12 AM</span>
        <span>6 AM</span>
        <span>12 PM</span>
        <span>6 PM</span>
        <span>11 PM</span>
      </div>
      <p className="mt-3 text-sm text-neutral-600">
        Most registrations around <span className="font-semibold text-neutral-900">{hourName(best)}–{hourName((best + 1) % 24)}</span> ({pct(hours[best], total)}%).
      </p>
    </div>
  );
}

function DeliveryHealth({ d }: { d: Dashboard["delivery"] }) {
  const rows = [
    { label: "Confirmation email", ...d.confirmation, href: "/settings" },
    { label: "Team email", ...d.team, href: "/settings" },
    { label: "WhatsApp", ...d.whatsapp, href: "/whatsapp" },
  ];
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label} className="flex items-center justify-between gap-3 text-sm">
          <Link href={r.href} className="font-medium hover:text-[#c74a00]">{r.label}</Link>
          <span className="flex flex-wrap justify-end gap-1.5">
            <Badge tone="green">{n(r.sent)} sent</Badge>
            {r.pending > 0 && <Badge tone="amber">{n(r.pending)} waiting</Badge>}
            {r.failed > 0 && <Badge tone="red">{n(r.failed)} failed</Badge>}
          </span>
        </li>
      ))}
      {d.whatsapp.skipped > 0 && <p className="text-xs text-neutral-500">{n(d.whatsapp.skipped)} WhatsApp messages skipped (number not on WhatsApp, or skipped by hand).</p>}
    </ul>
  );
}

function RecentList({ rows }: { rows: Recent[] }) {
  return (
    <Card title="Latest registrations" actions={<Link href="/enrolments" className="text-sm text-[#c74a00] hover:underline">View all</Link>}>
      {rows.length === 0 ? (
        <p className="text-sm text-neutral-500">No registrations in this period.</p>
      ) : (
        <ul className="divide-y divide-neutral-100">
          {rows.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <div className="min-w-0">
                <p className="truncate font-medium">{e.name}</p>
                <p className="truncate text-neutral-500">
                  {e.programme_title}
                  {e.city ? ` · ${e.city}` : ""}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <Badge tone={PAY[e.pay].tone}>
                  {PAY[e.pay].label}
                  {e.pay === "paid" && e.amount ? ` · ${money(Number(e.amount), e.currency ?? "INR")}` : ""}
                </Badge>
                <span className="text-xs text-neutral-400">{ago(e.created_at)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
