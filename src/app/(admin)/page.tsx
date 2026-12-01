"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, errorText, previewUrl, SITE_URL } from "@/lib/api";
import { useAdmin } from "@/components/AdminShell";
import { Badge, cx, IconLink, Notice, Segmented, Spinner } from "@/components/ui";

/* ------------------------------------------------------------------ types */

type Range = "today" | "24h" | "7d" | "30d" | "90d" | "all";
type Pay = "paid" | "inCheckout" | "unpaid" | "failed" | "refunded" | "free";

interface Counts { total: number; paid: number; inCheckout: number; unpaid: number; failed: number; refunded: number; free: number; revenue: number }
interface Point { bucket: string; total: number; paid: number; unpaid: number; free: number; revenue: number }
interface Ranked { label: string; count: number }
interface ProgrammeMeta { id: string; status: string; title: string; type: string; image: string; startDate: string; open: boolean; reason: string | null; filled: number; seats: number | null }
interface ProgrammeRow extends Counts { key: string; title: string; programme: ProgrammeMeta | null }
interface Delivery { sent: number; pending: number; failed: number }
interface Recent { id: string; name: string; programme_title: string; city: string; status: string; amount: string | null; currency: string | null; created_at: string; pay: Pay }
interface CalEvent {
  id: string;
  date: string;
  slug: string;
  title: string;
  type: string;
  kind: "free" | "paid";
  price: { amount: number | null; currency: string; compareAt: number | null };
  time: string;
  duration: string;
  mode: string;
  language: string;
  seats: number | null;
  filled: number;
  open: boolean;
  reason: string | null;
  stats: { total: number; paid: number; notPaid: number; free: number; revenue: number; last24h: number; last7d: number; lastAt: string | null; topSource: string | null; topCity: string | null };
}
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
  campaigns: Ranked[];
  cities: Ranked[];
  professions: Ranked[];
  hourly: number[];
  delivery: { confirmation: Delivery; team: Delivery; whatsapp: Delivery & { skipped: number } };
  recent: Recent[];
  calendar: { month: string; days: { day: number; total: number; paid: number; revenue: number }[]; events: CalEvent[] };
  programmeOptions: { slug: string; title: string; status: string }[];
}

/* -------------------------------------------------------------- constants */

const VIOLET = "#8b7cf6";
const ORANGE = "#ff5e00";
const SURFACE = "min-w-0 rounded-3xl bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-6";

const REVENUE_RANGES: { value: Range; label: string; long: string; prev: string }[] = [
  { value: "today", label: "Today", long: "Today", prev: "yesterday" },
  { value: "7d", label: "Week", long: "Last 7 days", prev: "previous 7 days" },
  { value: "30d", label: "Month", long: "Last 30 days", prev: "previous 30 days" },
  { value: "all", label: "All", long: "All time", prev: "" },
];
const REG_RANGES = REVENUE_RANGES.slice(0, 3);

const PAY: Record<Pay, { label: string; tone: "green" | "amber" | "red" | "blue" | "neutral" }> = {
  paid: { label: "Paid", tone: "green" },
  inCheckout: { label: "In checkout", tone: "amber" },
  unpaid: { label: "Not paid", tone: "amber" },
  failed: { label: "Failed", tone: "red" },
  refunded: { label: "Refunded", tone: "neutral" },
  free: { label: "Free", tone: "blue" },
};

const TYPE_TAG: Record<string, string> = {
  Workshop: "bg-amber-100 text-amber-800",
  Internship: "bg-emerald-100 text-emerald-800",
  Webinar: "bg-violet-100 text-violet-800",
  Bootcamp: "bg-sky-100 text-sky-800",
  Masterclass: "bg-rose-100 text-rose-800",
  Course: "bg-orange-100 text-orange-800",
};
const THUMBS = [
  "from-[#ff9a5c] to-[#ff5e00]",
  "from-[#b7acff] to-[#8b7cf6]",
  "from-[#7dd3fc] to-[#3b82f6]",
  "from-[#86efac] to-[#16a34a]",
  "from-[#fda4af] to-[#e11d48]",
];
const DONUT = [ORANGE, VIOLET, "#4fd18b", "#5ec8f0", "#f5c451", "#d4d4dc"];

const STORE_KEY = "edutou-overview";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/* ---------------------------------------------------------------- helpers */

const n = (v: number | null | undefined) => (v ?? 0).toLocaleString("en-IN");
const inr = (v: number | null | undefined) => `₹${(v ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const notPaid = (c: Counts) => c.unpaid + c.failed + c.inCheckout;
const hourName = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;

function readSaved() {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}");
    return {
      range: (REVENUE_RANGES.some((r) => r.value === v.range) ? v.range : "30d") as Range,
      regRange: (REG_RANGES.some((r) => r.value === v.regRange) ? v.regRange : "7d") as Range,
      programme: typeof v.programme === "string" ? v.programme : "",
    };
  } catch {
    return { range: "30d" as Range, regRange: "7d" as Range, programme: "" };
  }
}

/** IST "YYYY-MM" and day of month for now. */
function istToday() {
  const d = new Date(Date.now() + 5.5 * 3600e3);
  return { month: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`, day: d.getUTCDate() };
}
const shiftMonth = (m: string, by: number) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

/** "2026-12-01T14:00" (IST) -> short and long labels. */
function bucketLabel(b: string, kind: Dashboard["bucket"], style: "short" | "long" | "weekday" = "short") {
  const [date, time] = b.split("T");
  const [y, m, d] = date.split("-").map(Number);
  if (kind === "hour") {
    const h = hourName(Number(time.slice(0, 2)));
    return style === "long" ? `${d} ${MONTHS[m - 1]}, ${h}` : h;
  }
  if (style === "weekday") return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return kind === "week" ? `${style === "long" ? "Week of " : ""}${d} ${MONTHS[m - 1]}` : `${d} ${MONTHS[m - 1]}`;
}

function delta(now: number, before: number | undefined) {
  if (before == null) return null;
  if (before === 0) return now > 0 ? { text: "new", up: true } : null;
  const d = ((now - before) / before) * 100;
  return { text: `${Math.abs(d) >= 10 ? Math.round(Math.abs(d)) : Math.abs(d).toFixed(1)}%`, up: d >= 0 };
}

function ago(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/* ------------------------------------------------------------ small parts */

function DeltaPill({ d, prev }: { d: ReturnType<typeof delta>; prev: string }) {
  if (!d) return null;
  return (
    <span
      title={prev ? `vs ${prev}` : undefined}
      className={cx("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold", d.up ? "bg-[#4fd18b] text-[#0d3b23]" : "bg-red-100 text-red-700")}
    >
      {d.up ? "↗" : "↘"} {d.text}
    </span>
  );
}

function CardHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      {children}
    </div>
  );
}

const Arrow = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <path d="M7 17 17 7M8 7h9v9" />
  </svg>
);
const ChartIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
  </svg>
);

/* -------------------------------------------------------------- page */

export default function OverviewPage() {
  const { user } = useAdmin();
  const [saved] = useState(readSaved);
  const [range, setRange] = useState<Range>(saved.range);
  const [regRange, setRegRange] = useState<Range>(saved.regRange);
  const [programme, setProgramme] = useState(saved.programme);
  const [month, setMonth] = useState(() => istToday().month);
  const [data, setData] = useState<Dashboard | null>(null);
  const [regs, setRegs] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ range, regRange, programme }));
    } catch {}
  }, [range, regRange, programme]);

  const fetchRange = useCallback(
    (r: Range, m?: string) => {
      const q = new URLSearchParams({ range: r });
      if (programme) q.set("programme", programme);
      if (m) q.set("month", m);
      return api<{ data: Dashboard }>(`/api/cms/admin/dashboard?${q}`).then((x) => x.data);
    },
    [programme],
  );

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([fetchRange(range, month), regRange === range ? null : fetchRange(regRange)])
      .then(([main, second]) => {
        setData(main);
        setRegs(second ?? main);
        setError("");
      })
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
  }, [fetchRange, range, regRange, month]);

  // Load now, then every minute.
  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);

  const first = user.full_name?.trim().split(" ")[0];

  return (
    <>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{first ? `Welcome back, ${first}` : "Overview"}</h1>
          <p className="mt-1.5 text-sm text-neutral-500">Registrations and payments from edutou.in · times in IST · updates every minute</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={programme}
            onChange={(e) => setProgramme(e.target.value)}
            aria-label="Programme"
            className="min-w-0 flex-1 rounded-full bg-white px-4 py-2.5 text-sm shadow-[0_1px_2px_rgba(16,24,40,0.04)] outline-none sm:w-64 sm:flex-none"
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
          <Link href="/programmes/new" className="shrink-0 rounded-full bg-gradient-to-b from-[#ff8a3d] to-[#ff5e00] px-5 py-2.5 text-sm font-medium text-white shadow-sm shadow-orange-500/20">
            + New programme
          </Link>
        </div>
      </div>

      {error && (
        <div className="mb-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      {!data || !regs ? (
        !error && <Spinner />
      ) : (
        <div className={cx("space-y-4 transition-opacity", loading && "opacity-80")}>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
            <RevenueCard d={data} range={range} setRange={setRange} month={month} setMonth={setMonth} />
            <RegistrationsCard d={regs} range={regRange} setRange={setRegRange} />
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.7fr)]">
            <TopProgrammes rows={data.programmes} />
            <PaymentBubbles c={data.totals} rangeLabel={REVENUE_RANGES.find((r) => r.value === range)!.long} />
            <Audience d={data} className="md:col-span-2 xl:col-span-1" />
          </div>
          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <RecentList rows={data.recent} />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-1">
              <FollowUp s={data.statuses} />
              <DeliveryHealth d={data.delivery} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* --------------------------------------------------------- revenue card */

function RevenueCard({ d, range, setRange, month, setMonth }: { d: Dashboard; range: Range; setRange: (r: Range) => void; month: string; setMonth: (m: string) => void }) {
  const info = REVENUE_RANGES.find((r) => r.value === range)!;
  const p = d.previous;
  const revenue = d.currencies.find((c) => c.currency === "INR")?.amount ?? 0;
  return (
    <section className={SURFACE}>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="min-w-0">
          <CardHead title="Revenue">
            <Segmented label="Revenue period" value={range} onChange={setRange} options={REVENUE_RANGES} />
          </CardHead>
          <div className="mt-6 flex flex-wrap gap-x-14 gap-y-5">
            <div>
              <div className="flex items-center gap-3">
                <span className="text-4xl font-medium tracking-tight tabular-nums sm:text-[44px]">{inr(revenue)}</span>
                <DeltaPill d={delta(d.totals.revenue, p?.revenue)} prev={info.prev} />
              </div>
              <p className="mt-1 text-sm text-neutral-400">Collected · {info.long.toLowerCase()}</p>
            </div>
            <div>
              <div className="flex items-center gap-3">
                <span className="text-4xl font-medium tracking-tight tabular-nums sm:text-[44px]">{n(d.totals.paid)}</span>
                <DeltaPill d={delta(d.totals.paid, p?.paid)} prev={info.prev} />
              </div>
              <p className="mt-1 text-sm text-neutral-400">Paid registrations</p>
            </div>
          </div>
          <LineChart points={d.series} bucket={d.bucket} />
        </div>
        <div className="flex min-w-0 flex-col">
          <Calendar d={d} month={month} setMonth={setMonth} />
          <div className="mt-4 flex items-center justify-between rounded-2xl border border-neutral-100 px-4 py-3">
            <div>
              <p className="text-xs text-neutral-400">Collected today</p>
              <p className="text-3xl font-medium tracking-tight tabular-nums">{inr(d.today.revenue)}</p>
              <p className="text-xs text-neutral-400">
                {n(d.today.paid)} paid · {n(d.today.total)} registered today
              </p>
            </div>
            <IconLink href="/payments" label="Open payments">
              <ChartIcon />
            </IconLink>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Registrations (violet, left axis) and revenue (orange, own scale) with a hover marker. */
function LineChart({ points, bucket }: { points: Point[]; bucket: Dashboard["bucket"] }) {
  const W = 640, H = 250, L = 30, R = 8, T = 44, B = 216;
  const maxReg = Math.max(1, ...points.map((p) => p.total));
  const top = maxReg <= 4 ? 4 : Math.ceil(maxReg / 4) * 4;
  const maxRev = Math.max(1, ...points.map((p) => p.revenue));
  const best = points.reduce((bi, p, i) => (p.total > points[bi].total ? i : bi), Math.max(0, points.length - 1));
  const [hover, setHover] = useState<number | null>(null);
  const at = hover ?? best;
  const xs = (i: number) => L + (points.length <= 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (points.length - 1));
  const yReg = (v: number) => B - (v / top) * (B - T);
  const yRev = (v: number) => B - (v / maxRev) * (B - T) * 0.85;
  const path = (ys: number[]) =>
    ys
      .map((y, i) => {
        if (!i) return `M${xs(0)},${y}`;
        const px = xs(i - 1), x = xs(i), cx = (px + x) / 2;
        return `C${cx},${ys[i - 1]} ${cx},${y} ${x},${y}`;
      })
      .join(" ");
  const reg = points.map((p) => yReg(p.total));
  const rev = points.map((p) => yRev(p.revenue));
  const every = Math.max(1, Math.ceil(points.length / 8));
  const total = points.reduce((a, p) => a + p.total, 0);
  const cur = points[at];

  if (total === 0) return <p className="flex h-[250px] items-center justify-center text-sm text-neutral-400">No registrations in this period yet.</p>;

  return (
    <div className="relative mt-4">
      {cur && (
        <div
          className="pointer-events-none absolute top-0 z-10 flex gap-1.5 whitespace-nowrap"
          // Anchored at the point but shifted by the same share of its own width, so it never leaves the chart.
          style={{ left: `${(xs(at) / W) * 100}%`, transform: `translateX(-${(xs(at) / W) * 100}%)` }}
        >
          <span className="flex items-center gap-1.5 rounded-full bg-[#26272d] px-3 py-1 text-xs text-white">
            <i className="h-1.5 w-1.5 rounded-full" style={{ background: VIOLET }} />
            {n(cur.total)} registered
          </span>
          <span className="flex items-center gap-1.5 rounded-full bg-[#26272d] px-3 py-1 text-xs text-white">
            <i className="h-1.5 w-1.5 rounded-full" style={{ background: ORANGE }} />
            {inr(cur.revenue)}
          </span>
        </div>
      )}
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Registrations and revenue over time" onMouseLeave={() => setHover(null)}>
        <defs>
          <linearGradient id="regFill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={VIOLET} stopOpacity=".22" />
            <stop offset="1" stopColor={VIOLET} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, top / 2, top].map((v) => (
          <g key={v}>
            <text x="0" y={yReg(v) + 4} fontSize="11" fill="#a3a3ad">{v}</text>
            <line x1={L} x2={W - R} y1={yReg(v)} y2={yReg(v)} stroke="#f1f1f4" />
          </g>
        ))}
        {points.map((p, i) => (
          <line key={p.bucket} x1={xs(i)} x2={xs(i)} y1={reg[i]} y2={B} stroke={VIOLET} strokeOpacity=".08" strokeWidth={Math.max(2, Math.min(6, (W - L) / points.length / 3))} />
        ))}
        <path d={`${path(reg)} L${xs(points.length - 1)},${B} L${xs(0)},${B} Z`} fill="url(#regFill)" />
        <path d={path(reg)} fill="none" stroke={VIOLET} strokeWidth="2.5" />
        <path d={path(rev)} fill="none" stroke={ORANGE} strokeWidth="2.5" />
        <line x1={xs(at)} x2={xs(at)} y1={T - 14} y2={B} stroke="#26272d" strokeDasharray="4 4" />
        <circle cx={xs(at)} cy={reg[at]} r="6" fill="#fff" stroke={VIOLET} strokeWidth="2.5" />
        {points.map((p, i) => {
          const show = i % every === 0 || i === at;
          if (!show) return null;
          const label = bucketLabel(p.bucket, bucket).replace(/ [A-Z][a-z]{2}$/, "");
          return i === at ? (
            <g key={p.bucket}>
              <rect x={xs(i) - 22} y={B + 8} width="44" height="22" rx="11" fill="#26272d" />
              <text x={xs(i)} y={B + 23} textAnchor="middle" fontSize="11" fill="#fff">{label}</text>
            </g>
          ) : (
            Math.abs(i - at) >= every / 1.5 && (
              <text key={p.bucket} x={xs(i)} y={B + 23} textAnchor="middle" fontSize="11" fill="#a3a3ad">{label}</text>
            )
          );
        })}
        {points.map((p, i) => (
          <rect
            key={`h${p.bucket}`}
            x={xs(i) - (W - L) / points.length / 2}
            y={0}
            width={(W - L) / points.length}
            height={B}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
            onClick={() => setHover(i)}
          >
            <title>{`${bucketLabel(p.bucket, bucket, "long")}: ${p.total} registered, ${p.paid} paid, ${inr(p.revenue)}`}</title>
          </rect>
        ))}
      </svg>
      <div className="flex gap-4 text-xs text-neutral-500">
        <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full" style={{ background: VIOLET }} />Registrations</span>
        <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full" style={{ background: ORANGE }} />Revenue</span>
        {cur && <span className="ml-auto">{bucketLabel(cur.bucket, bucket, "long")}</span>}
      </div>
    </div>
  );
}

/** Month calendar: programme start dates (violet = paid, green = free), days with registrations (dot), today (outline).
 *  Click a date for the programme details and insights, or that day's registrations. */
function Calendar({ d, month, setMonth }: { d: Dashboard; month: string; setMonth: (m: string) => void }) {
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // Monday first
  const prevDays = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  const today = istToday();
  const byDay = new Map(d.calendar.days.map((x) => [x.day, x]));
  const events = new Map<number, CalEvent[]>();
  for (const e of d.calendar.events) {
    const day = Number(e.date.slice(8, 10));
    events.set(day, [...(events.get(day) ?? []), e]);
  }
  const trail = (7 - ((lead + days) % 7)) % 7;
  const [open, setOpen] = useState<number | null>(null);

  // Close the popup on Escape.
  useEffect(() => {
    if (open == null) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const changeMonth = (by: number) => {
    setOpen(null);
    setMonth(shiftMonth(month, by));
  };

  return (
    <div className="relative">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-full bg-[#f1f1f4] p-1">
          <button type="button" onClick={() => changeMonth(-1)} aria-label="Previous month" className="grid h-7 w-7 place-items-center rounded-full text-neutral-500 hover:bg-white">‹</button>
          <span className="px-1 text-sm font-medium">{MONTHS_LONG[m - 1]} {y}</span>
          <button type="button" onClick={() => changeMonth(1)} aria-label="Next month" className="grid h-7 w-7 place-items-center rounded-full text-neutral-500 hover:bg-white">›</button>
        </div>
        <IconLink href="/programmes" label="Programmes">
          <Arrow />
        </IconLink>
      </div>
      <div className="mt-4 grid grid-cols-7 gap-1.5 text-center">
        {["M", "T", "W", "T", "F", "S", "S"].map((w, i) => (
          <span key={i} className="text-[11px] text-neutral-400">{w}</span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`p${i}`} className="grid h-9 place-items-center rounded-xl bg-[#fafafc] text-xs text-neutral-300">{prevDays - lead + i + 1}</span>
        ))}
        {Array.from({ length: days }, (_, i) => {
          const day = i + 1;
          const stat = byDay.get(day);
          const ev = events.get(day);
          const kind = ev ? (ev.every((e) => e.kind === "free") ? "free" : ev.every((e) => e.kind === "paid") ? "paid" : "mixed") : null;
          const isToday = month === today.month && day === today.day;
          const clickable = Boolean(ev || (stat && stat.total > 0));
          const label = `${day} ${MONTHS_LONG[m - 1]}${ev ? `: ${ev.map((e) => `${e.title} (${e.kind})`).join(", ")}` : ""}${stat ? `, ${stat.total} registered` : ""}`;
          return (
            <button
              key={day}
              type="button"
              disabled={!clickable}
              onClick={() => setOpen(open === day ? null : day)}
              aria-label={label}
              aria-expanded={clickable ? open === day : undefined}
              title={label}
              className={cx(
                "relative grid h-9 place-items-center overflow-hidden rounded-xl text-[13px] transition disabled:cursor-default",
                kind === "paid" && "bg-gradient-to-b from-[#b7acff] to-[#8b7cf6] font-semibold text-white",
                kind === "free" && "bg-gradient-to-b from-[#7ee2a8] to-[#22b864] font-semibold text-white",
                kind === "mixed" && "bg-[linear-gradient(135deg,#8b7cf6_0_50%,#22b864_50%_100%)] font-semibold text-white",
                !kind && "bg-[#f6f6f9] text-neutral-600",
                !kind && clickable && "hover:bg-[#ececf2]",
                kind && "hover:brightness-105",
                isToday && !kind && "font-semibold text-neutral-900 ring-2 ring-inset ring-[#ff5e00]",
                isToday && kind && "ring-2 ring-[#ff5e00]",
                open === day && "ring-2 ring-neutral-900",
              )}
            >
              {/* FREE / PAID written faintly behind the date. */}
              {kind && (
                <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0.5 text-center text-[7.5px] font-extrabold uppercase tracking-[0.12em] text-white/75">
                  {kind === "mixed" ? "Both" : kind}
                </span>
              )}
              <span className={cx("relative", kind && "-translate-y-1")}>{day}</span>
              {stat && stat.total > 0 && !kind && <i className="absolute bottom-1 h-1 w-1 rounded-full bg-[#ff5e00]" />}
              {stat && stat.total > 0 && kind && <i className="absolute right-1 top-1 h-1 w-1 rounded-full bg-white" />}
            </button>
          );
        })}
        {Array.from({ length: trail }, (_, i) => (
          <span key={`n${i}`} className="grid h-9 place-items-center rounded-xl bg-[#fafafc] text-xs text-neutral-300">{i + 1}</span>
        ))}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-neutral-400">
        <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-[#8b7cf6]" />Paid programme</span>
        <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-[#22b864]" />Free programme</span>
        <span className="flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full bg-[#ff5e00]" />Registrations</span>
      </div>

      {open != null && (
        <>
          <button type="button" aria-label="Close" className="fixed inset-0 z-30 cursor-default" onClick={() => setOpen(null)} />
          <DayPopup
            date={`${y}-${String(m).padStart(2, "0")}-${String(open).padStart(2, "0")}`}
            events={events.get(open) ?? []}
            stat={byDay.get(open) ?? null}
            onClose={() => setOpen(null)}
          />
        </>
      )}
    </div>
  );
}

/** Popup for a calendar date: each programme starting that day with insights, plus that day's registrations. */
function DayPopup({ date, events, stat, onClose }: { date: string; events: CalEvent[]; stat: Dashboard["calendar"]["days"][number] | null; onClose: () => void }) {
  const [y, m, d] = date.split("-").map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const today = istToday();
  const [ty, tm] = today.month.split("-").map(Number);
  const daysAway = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, today.day)) / 86400e3);
  const when = daysAway === 0 ? "Today" : daysAway === 1 ? "Tomorrow" : daysAway > 1 ? `In ${daysAway} days` : daysAway === -1 ? "Yesterday" : `${-daysAway} days ago`;

  return (
    <div
      role="dialog"
      aria-label={`${weekday}, ${d} ${MONTHS_LONG[m - 1]}`}
      className="absolute inset-x-0 top-12 z-40 max-h-[520px] overflow-y-auto rounded-3xl bg-white p-4 shadow-[0_16px_50px_rgba(16,24,40,0.18)] ring-1 ring-neutral-100 lg:-left-16 lg:right-0"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">{weekday}, {d} {MONTHS_LONG[m - 1]} {y}</p>
          <p className="text-xs text-neutral-400">{when}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-full bg-[#f1f1f4] text-neutral-500 hover:text-neutral-900">✕</button>
      </div>

      {events.map((e) => (
        <EventInsights key={e.slug} e={e} daysAway={daysAway} />
      ))}

      {stat && stat.total > 0 && (
        <div className="mt-3 rounded-2xl bg-[#f6f6f9] p-3 text-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400">Registrations on this day</p>
          <p className="mt-1">
            <b className="font-semibold">{n(stat.total)}</b> registered · <span className="text-[#6d5ee0]">{n(stat.paid)} paid</span> · {inr(stat.revenue)}
          </p>
        </div>
      )}
      {events.length === 0 && (!stat || stat.total === 0) && <p className="mt-3 text-sm text-neutral-400">Nothing on this day.</p>}
    </div>
  );
}

function EventInsights({ e, daysAway }: { e: CalEvent; daysAway: number }) {
  const s = e.stats;
  const started = s.paid + s.notPaid;
  const left = e.seats != null ? Math.max(0, e.seats - e.filled) : null;
  const price = e.kind === "paid" && e.price.amount != null ? `${e.price.currency === "INR" ? "₹" : `${e.price.currency} `}${e.price.amount.toLocaleString("en-IN")}` : "Free";
  const insights: string[] = [];
  if (s.total === 0) insights.push("No registrations yet. Share the enrol link to get the first ones.");
  if (left != null && left > 0 && daysAway > 0) insights.push(`Needs about ${Math.ceil(left / daysAway)} a day to fill the ${n(left)} seats left.`);
  if (left === 0) insights.push("All seats are taken.");
  if (e.kind === "paid" && started > 0) insights.push(`${pct(s.paid, started)}% of people who started paying finished (${n(s.notPaid)} did not). Follow up with them on WhatsApp.`);
  if (s.topSource) insights.push(`Most come from ${s.topSource.toLowerCase() === "direct" ? "direct visits" : s.topSource}${s.topCity ? `, mostly ${s.topCity}` : ""}.`);
  if (s.last24h > 0) insights.push(`${n(s.last24h)} registered in the last 24 hours.`);
  else if (s.total > 0 && daysAway > 0 && s.last7d === 0) insights.push("No new registrations this week: time for a reminder post.");
  const siteUrl = SITE_URL;

  return (
    <div className="mt-3 rounded-2xl border border-neutral-100 p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={cx("rounded-md px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-white", e.kind === "paid" ? "bg-[#8b7cf6]" : "bg-[#22b864]")}>{e.kind}</span>
        {e.type && <span className={cx("rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold", TYPE_TAG[e.type] ?? "bg-neutral-100 text-neutral-700")}>{e.type}</span>}
        <Badge tone={e.open ? "green" : "red"}>{e.open ? "Registrations open" : "Closed"}</Badge>
      </div>
      <p className="mt-2 font-semibold leading-snug">{e.title}</p>
      <p className="mt-0.5 text-xs text-neutral-500">
        {[price + (e.price.compareAt ? ` (was ${e.price.compareAt.toLocaleString("en-IN")})` : ""), e.time, e.duration, e.mode, e.language].filter(Boolean).join(" · ")}
      </p>

      <div className="mt-3 grid grid-cols-3 gap-1.5">
        <MiniStat label="Registered" value={n(s.total)} />
        {e.kind === "paid" ? <MiniStat label="Paid" value={n(s.paid)} tint="violet" /> : <MiniStat label="Last 7 days" value={n(s.last7d)} />}
        {e.kind === "paid" ? <MiniStat label="Revenue" value={inr(s.revenue)} tint="orange" /> : <MiniStat label="Last 24 h" value={n(s.last24h)} />}
      </div>

      {e.seats != null && (
        <div className="mt-3">
          <div className="flex justify-between text-xs text-neutral-500">
            <span>Seats {n(e.filled)} / {n(e.seats)}</span>
            <span>{n(left ?? 0)} left</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#f1f1f4]">
            <div className="h-full rounded-full" style={{ width: `${Math.min(100, pct(e.filled, e.seats))}%`, background: left === 0 ? "#ef4444" : pct(e.filled, e.seats) >= 80 ? "#f59e0b" : e.kind === "paid" ? VIOLET : "#22b864" }} />
          </div>
        </div>
      )}

      {insights.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-neutral-600">
          {insights.slice(0, 4).map((t) => (
            <li key={t} className="flex gap-1.5">
              <span className="text-[#ff5e00]">•</span>
              {t}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap gap-1.5">
        <Link href={`/programmes/${e.id}`} className="rounded-full bg-gradient-to-b from-[#ff8a3d] to-[#ff5e00] px-3 py-1.5 text-xs font-medium text-white">Edit</Link>
        <Link href={`/enrolments?programme=${encodeURIComponent(e.slug)}`} className="rounded-full border border-[#ff5e00] px-3 py-1.5 text-xs font-medium text-[#c74a00]">Registrations</Link>
        <a href={`${siteUrl}/enroll?programme=${encodeURIComponent(e.slug)}`} target="_blank" rel="noreferrer" className="rounded-full bg-[#f1f1f4] px-3 py-1.5 text-xs font-medium text-neutral-700">Enrol link ↗</a>
      </div>
    </div>
  );
}

function MiniStat({ label, value, tint }: { label: string; value: string; tint?: "violet" | "orange" }) {
  return (
    <div className={cx("rounded-xl px-2.5 py-2", tint === "violet" ? "bg-[#f1edff]" : tint === "orange" ? "bg-[#fff0e6]" : "bg-[#f6f6f9]")}>
      <p className="text-[10.5px] text-neutral-500">{label}</p>
      <p className="truncate text-base font-semibold tabular-nums">{value}</p>
    </div>
  );
}

/* ---------------------------------------------------- registrations card */

function RegistrationsCard({ d, range, setRange }: { d: Dashboard; range: Range; setRange: (r: Range) => void }) {
  const info = REVENUE_RANGES.find((r) => r.value === range)!;
  const pts = d.series;
  const max = Math.max(1, ...pts.map((p) => p.total));
  const best = pts.reduce((bi, p, i) => (p.total > pts[bi].total ? i : bi), Math.max(0, pts.length - 1));
  const H = 220;
  const every = pts.length > 12 ? Math.ceil(pts.length / 6) : 1;
  const label = (p: Point) => (d.bucket === "hour" ? bucketLabel(p.bucket, "hour") : pts.length <= 8 ? bucketLabel(p.bucket, d.bucket, "weekday") : bucketLabel(p.bucket, d.bucket).split(" ")[0]);

  return (
    <section className={cx(SURFACE, "flex flex-col")}>
      <CardHead title="Registrations">
        <Segmented label="Registrations period" value={range} onChange={setRange} options={REG_RANGES} />
      </CardHead>
      <div className="mt-6 flex items-start justify-between gap-3">
        <div>
          <p className="text-4xl font-medium tracking-tight tabular-nums sm:text-[44px]">{n(d.totals.total)}</p>
          <p className="mt-1 text-sm text-neutral-400">{info.long}</p>
          <div className="mt-1">
            <DeltaPill d={delta(d.totals.total, d.previous?.total)} prev={info.prev} />
          </div>
        </div>
        <div className="flex gap-2">
          <Link href="/payments" className="flex h-[76px] w-[100px] flex-col justify-between rounded-2xl bg-gradient-to-br from-[#f1edff] to-white p-3 ring-1 ring-inset ring-[#eee9ff]">
            <span className="text-[11px] font-semibold text-[#6d5ee0]">● Paid</span>
            <span className="text-right text-2xl font-medium tabular-nums">{n(d.totals.paid)}</span>
          </Link>
          <Link href="/payments" className="flex h-[76px] w-[100px] flex-col justify-between rounded-2xl bg-gradient-to-br from-[#fff0e6] to-white p-3 ring-1 ring-inset ring-[#ffe5d4]">
            <span className="text-[11px] font-semibold text-[#e65400]">● Not paid</span>
            <span className="text-right text-2xl font-medium tabular-nums">{n(notPaid(d.totals))}</span>
          </Link>
        </div>
      </div>

      <div className="mt-6 flex flex-1 items-end gap-1 sm:gap-1.5" style={{ minHeight: H + 26 }}>
        {pts.map((p, i) => {
          const scale = (v: number) => (v / max) * (H - 34);
          const hl = i === best && p.total > 0;
          const np = p.unpaid;
          const tip = `${bucketLabel(p.bucket, d.bucket, "long")}: ${p.total} registered · ${p.paid} paid · ${np} not paid · ${p.free} free`;
          return (
            <div key={p.bucket} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={tip}>
              {hl ? (
                <>
                  {p.paid > 0 && (
                    <div className="relative flex w-full justify-center rounded-xl bg-gradient-to-b from-[#b7acff] to-[#8b7cf6]" style={{ height: scale(p.paid) + 18 }}>
                      {pts.length <= 12 && <span className="absolute top-1 rounded-full bg-white px-1.5 text-xs font-semibold">{p.paid}</span>}
                    </div>
                  )}
                  {np > 0 && (
                    <div className="relative flex w-full justify-center rounded-xl bg-gradient-to-b from-[#ff9a5c] to-[#ff5e00]" style={{ height: scale(np) + 18 }}>
                      {pts.length <= 12 && <span className="absolute top-1 rounded-full bg-white px-1.5 text-xs font-semibold">{np}</span>}
                    </div>
                  )}
                  {p.free > 0 && <div className="w-full rounded-xl bg-[repeating-linear-gradient(135deg,#f4f4f7_0_6px,#e6e6ee_6px_7px)]" style={{ height: scale(p.free) + 8 }} />}
                </>
              ) : (
                <>
                  <div className="relative w-full rounded-xl bg-[#f4f4f7]" style={{ height: scale(p.paid + np) + 10 }}>
                    {pts.length <= 12 && <i className="absolute left-1/2 top-2 h-0.5 w-3 -translate-x-1/2 rounded bg-[#cfcfd8]" />}
                  </div>
                  <div className="w-full rounded-xl bg-[repeating-linear-gradient(135deg,#f4f4f7_0_6px,#e6e6ee_6px_7px)]" style={{ height: scale(p.free) + 8 }} />
                </>
              )}
              <span className="h-4 whitespace-nowrap text-[11px] text-neutral-400">{i % every === 0 || hl ? label(p) : ""}</span>
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex justify-center gap-4 text-[11px] text-neutral-500">
        <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full" style={{ background: VIOLET }} />Paid</span>
        <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full" style={{ background: ORANGE }} />Not paid</span>
        <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-[#d8d8e0]" />Free</span>
      </div>
    </section>
  );
}

/* -------------------------------------------------------- top programmes */

function TopProgrammes({ rows }: { rows: ProgrammeRow[] }) {
  const sorted = useMemo(() => [...rows].sort((a, b) => b.total - a.total || a.title.localeCompare(b.title)), [rows]);
  return (
    <section className={cx(SURFACE, "flex flex-col")}>
      <CardHead title="Top programmes">
        <IconLink href="/programmes" label="All programmes">
          <Arrow />
        </IconLink>
      </CardHead>
      {sorted.length === 0 ? (
        <p className="mt-6 text-sm text-neutral-400">No programmes yet.</p>
      ) : (
        <ul className="-mx-1 mt-4 max-h-[300px] space-y-2 overflow-y-auto px-1">
          {sorted.map((r, i) => {
            const m = r.programme;
            const initials = (r.title.match(/\b[A-Za-z]/g) ?? ["?"]).slice(0, 2).join("").toUpperCase();
            return (
              <li key={r.key}>
                <Link href={m ? `/programmes/${m.id}` : "/enrolments"} className={cx("flex items-center gap-3 rounded-2xl p-1.5 transition hover:bg-[#f6f6f9]", i === 0 && "bg-gradient-to-r from-[#f6f6f9] to-white")}>
                  {typeof m?.image === "string" && m.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={previewUrl(m.image)} alt="" className="h-14 w-12 shrink-0 rounded-xl object-cover" />
                  ) : (
                    <span className={cx("grid h-14 w-12 shrink-0 place-items-center rounded-xl bg-gradient-to-b text-base font-bold text-white", THUMBS[i % THUMBS.length])}>{initials}</span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{r.key === "general" ? "General enquiries" : r.title}</span>
                    <span className="mt-1 flex items-center gap-1.5">
                      {m?.type && <span className={cx("rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold", TYPE_TAG[m.type] ?? "bg-neutral-100 text-neutral-700")}>{m.type}</span>}
                      <span className="truncate text-[11px] text-neutral-400">
                        {m?.seats ? `${n(m.filled)}/${n(m.seats)} seats` : `${n(r.paid)} paid`}
                        {m && !m.open ? " · closed" : ""}
                      </span>
                    </span>
                  </span>
                  <span className={cx("grid h-14 w-14 shrink-0 place-items-center rounded-2xl text-xl tabular-nums", i === 0 ? "bg-gradient-to-b from-[#ede8ff] to-[#f8f6ff]" : "bg-[#f6f6f9]")}>{n(r.total)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/* -------------------------------------------------------- payment bubbles */

function PaymentBubbles({ c, rangeLabel }: { c: Counts; rangeLabel: string }) {
  const items = [
    { key: "paid", label: "Paid", v: c.paid, bg: "bg-gradient-to-b from-[#b7acff] to-[#8b7cf6]", ink: "text-[#1c1640]" },
    { key: "free", label: "Free", v: c.free, bg: "bg-[repeating-linear-gradient(135deg,#ffb27f_0_7px,#ff9a5c_7px_9px)]", ink: "text-[#3b1600]" },
    { key: "notpaid", label: "Not paid", v: c.unpaid + c.inCheckout, bg: "bg-gradient-to-b from-[#9be7ff] to-[#5ec8f0]", ink: "text-[#05364a]" },
    { key: "failed", label: "Failed", v: c.failed + c.refunded, bg: "bg-[#d9f7e6]", ink: "text-[#0f5a32]" },
  ]
    .filter((x) => x.v > 0)
    .sort((a, b) => b.v - a.v);
  // Slots like the reference: big bottom-left, overlapping bottom-right, top, small top-right (in % of a 300×260 box).
  const slots = [
    { size: 58, left: 33, top: 60, text: "text-[40px]" },
    { size: 42, left: 72, top: 70, text: "text-[28px]" },
    { size: 30, left: 56, top: 19, text: "text-[20px]" },
    { size: 15, left: 85, top: 26, text: "text-sm" },
  ];
  return (
    <section className={cx(SURFACE, "flex flex-col")}>
      <CardHead title="Payment status">
        <IconLink href="/payments" label="Payments">
          <Arrow />
        </IconLink>
      </CardHead>
      <p className="mt-1 text-xs text-neutral-400">{rangeLabel} · {n(c.total)} registrations</p>
      {c.total === 0 ? (
        <p className="flex flex-1 items-center justify-center py-16 text-sm text-neutral-400">No registrations in this period.</p>
      ) : (
        <div className="relative mx-auto mt-2 aspect-[300/260] w-full max-w-[320px]">
          {items.map((x, i) => {
            const s = slots[i];
            return (
              <div
                key={x.key}
                title={`${x.label}: ${x.v}`}
                className={cx("absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full text-center ring-4 ring-white", x.bg, x.ink)}
                style={{ width: `${s.size}%`, aspectRatio: "1", left: `${s.left}%`, top: `${s.top}%`, zIndex: i + 1 }}
              >
                <b className={cx("font-medium leading-none tracking-tight", s.text)}>{pct(x.v, c.total)}%</b>
                {i < 3 && <small className="mt-1 text-[11px]">{x.label} · {n(x.v)}</small>}
              </div>
            );
          })}
        </div>
      )}
      {items.length > 3 && <p className="text-center text-xs text-neutral-400">{items[3].label} · {n(items[3].v)}</p>}
    </section>
  );
}

/* ----------------------------------------------- sources, hours, cities */

function Audience({ d, className }: { d: Dashboard; className?: string }) {
  const src = d.sources.slice(0, 5);
  const rest = d.sources.slice(5).reduce((a, s) => a + s.count, 0);
  const parts = rest ? [...src, { label: "Other", count: rest }] : src;
  const total = parts.reduce((a, s) => a + s.count, 0);
  // Each slice starts where the previous one ended (12 o'clock = offset 25).
  const slices = parts.map((s, i) => {
    const before = parts.slice(0, i).reduce((a, x) => a + x.count, 0);
    return { ...s, len: total ? (s.count / total) * 100 : 0, offset: 25 - (total ? (before / total) * 100 : 0) };
  });
  const hours = d.hourly;
  const hmax = Math.max(1, ...hours);
  const peak = hours.indexOf(Math.max(...hours));
  const htotal = hours.reduce((a, b) => a + b, 0);
  const cities = d.cities.slice(0, 5);

  return (
    <section className={cx(SURFACE, className)}>
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-[minmax(0,1fr)_220px]">
        <div className="min-w-0">
          <CardHead title="Where they came from" />
          {total === 0 ? (
            <p className="mt-6 text-sm text-neutral-400">No registrations in this period.</p>
          ) : (
            <div className="mt-4 flex items-center gap-5">
              <svg viewBox="0 0 42 42" className="h-32 w-32 shrink-0" role="img" aria-label="Registrations by source">
                <circle cx="21" cy="21" r="15.9" fill="none" stroke="#f4f4f7" strokeWidth="6" />
                {slices.map((s, i) => (
                  <circle
                    key={s.label}
                    cx="21"
                    cy="21"
                    r="15.9"
                    fill="none"
                    stroke={DONUT[i % DONUT.length]}
                    strokeWidth="6"
                    pathLength={100}
                    strokeDasharray={`${Math.max(0.5, s.len - (slices.length > 1 ? 1.5 : 0))} ${100 - Math.max(0.5, s.len - (slices.length > 1 ? 1.5 : 0))}`}
                    strokeDashoffset={s.offset}
                  />
                ))}
                <text x="21" y="21" textAnchor="middle" fontSize="7" fontWeight="600" fill="#17181c">{n(total)}</text>
                <text x="21" y="26.5" textAnchor="middle" fontSize="3" fill="#a3a3ad">registrations</text>
              </svg>
              <ul className="min-w-0 flex-1 space-y-2 text-sm">
                {parts.map((s, i) => (
                  <li key={s.label} className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <i className="h-2 w-2 shrink-0 rounded-full" style={{ background: DONUT[i % DONUT.length] }} />
                      <span className="truncate capitalize">{s.label}</span>
                    </span>
                    <b className="font-semibold tabular-nums">{n(s.count)}</b>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {htotal > 0 && (
            <div className="mt-6">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">Busiest hours</p>
                <p className="text-xs text-neutral-400">Peak {hourName(peak)}–{hourName((peak + 1) % 24)}</p>
              </div>
              <div className="mt-2 flex h-16 items-end gap-[3px]">
                {hours.map((v, h) => (
                  <i
                    key={h}
                    title={`${hourName(h)}: ${v}`}
                    className={cx("flex-1 rounded-t", h === peak ? "bg-gradient-to-b from-[#ff9a5c] to-[#ff5e00]" : v ? "bg-[#ffe3d1]" : "bg-[#f4f4f7]")}
                    style={{ height: `${Math.max(6, (v / hmax) * 100)}%` }}
                  />
                ))}
              </div>
              <div className="mt-1 flex justify-between text-[10px] text-neutral-400">
                <span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span><span>11 PM</span>
              </div>
            </div>
          )}
        </div>
        <div className="min-w-0">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-4xl font-medium tracking-tight tabular-nums">{n(d.cities.length)}</p>
              <p className="text-sm text-neutral-400">Top cities</p>
            </div>
            <IconLink href="/enrolments" label="Registrations">
              <Arrow />
            </IconLink>
          </div>
          <ul className="mt-4 space-y-1">
            {cities.length === 0 && <li className="text-sm text-neutral-400">No registrations yet.</li>}
            {cities.map((c, i) => (
              <li key={c.label} className={cx("flex items-center justify-between rounded-xl px-3 py-2.5 text-sm", i === 0 && "bg-gradient-to-r from-[#f1edff] to-white ring-1 ring-inset ring-[#eee9ff]")}>
                <span className="flex min-w-0 items-center gap-2.5">
                  <em className="grid h-6 w-6 shrink-0 place-items-center rounded-lg text-[10px] font-bold not-italic text-white" style={{ background: DONUT[i % DONUT.length] }}>
                    {c.label.slice(0, 2).toUpperCase()}
                  </em>
                  <span className="truncate">{c.label}</span>
                </span>
                <b className="font-semibold tabular-nums">{n(c.count)}</b>
              </li>
            ))}
          </ul>
          {d.professions.length > 0 && (
            <p className="mt-3 text-xs text-neutral-400">
              Mostly {d.professions[0].label.toLowerCase()}s ({pct(d.professions[0].count, d.totals.total)}%)
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

/* --------------------------------------------------------- bottom row */

function RecentList({ rows }: { rows: Recent[] }) {
  return (
    <section className={SURFACE}>
      <CardHead title="Latest registrations">
        <Link href="/enrolments" className="rounded-full bg-[#f1f1f4] px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-[#e8e8ee]">View all</Link>
      </CardHead>
      {rows.length === 0 ? (
        <p className="mt-6 text-sm text-neutral-400">No registrations in this period.</p>
      ) : (
        <ul className="mt-3 divide-y divide-neutral-100">
          {rows.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 py-3 text-sm">
              <span className="flex min-w-0 items-center gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#f1f1f4] text-sm font-semibold text-neutral-600">{e.name.charAt(0).toUpperCase()}</span>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{e.name}</span>
                  <span className="block truncate text-neutral-400">{e.programme_title}{e.city ? ` · ${e.city}` : ""}</span>
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <Badge tone={PAY[e.pay].tone}>
                  {PAY[e.pay].label}
                  {e.pay === "paid" && e.amount ? ` · ${inr(Number(e.amount))}` : ""}
                </Badge>
                <span className="text-xs text-neutral-400">{ago(e.created_at)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function FollowUp({ s }: { s: Dashboard["statuses"] }) {
  const rows = [
    { key: "new" as const, label: "New", color: ORANGE },
    { key: "contacted" as const, label: "Contacted", color: "#5ec8f0" },
    { key: "enrolled" as const, label: "Enrolled", color: VIOLET },
    { key: "not_interested" as const, label: "Not interested", color: "#d4d4dc" },
  ];
  const total = rows.reduce((a, r) => a + s[r.key], 0);
  return (
    <section className={SURFACE}>
      <CardHead title="Follow-up" />
      <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-[#f4f4f7]">
        {rows.map((r) => s[r.key] > 0 && <span key={r.key} style={{ width: `${pct(s[r.key], total)}%`, background: r.color }} />)}
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-2">
        {rows.map((r) => (
          <li key={r.key} className="rounded-2xl bg-[#f6f6f9] px-3 py-2.5">
            <span className="flex items-center gap-1.5 text-xs text-neutral-500"><i className="h-2 w-2 rounded-full" style={{ background: r.color }} />{r.label}</span>
            <span className="mt-0.5 block text-xl font-medium tabular-nums">{n(s[r.key])}</span>
          </li>
        ))}
      </ul>
      {s.new > 0 && <p className="mt-3 text-xs text-neutral-400">{n(s.new)} still waiting for a first call.</p>}
    </section>
  );
}

function DeliveryHealth({ d }: { d: Dashboard["delivery"] }) {
  const rows = [
    { label: "Confirmation email", ...d.confirmation, href: "/settings" },
    { label: "Team email", ...d.team, href: "/settings" },
    { label: "WhatsApp", ...d.whatsapp, href: "/whatsapp" },
  ];
  return (
    <section className={SURFACE}>
      <CardHead title="Messages sent" />
      <ul className="mt-4 space-y-3">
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
      </ul>
    </section>
  );
}
