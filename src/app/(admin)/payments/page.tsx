"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errorText, json } from "@/lib/api";
import { formatMoney, type Enrolment, type PaymentStatus } from "@/lib/types";
import { PageHeader } from "@/components/AdminShell";
import { Badge, Button, cx, inputClass, Notice, Segmented, Spinner } from "@/components/ui";

interface PayStatus {
  configured: boolean;
  mode: "live" | "test" | null;
  keyId: string;
  webhookConfigured: boolean;
  webhookUrl: string;
  totals: { currency: string; paid: number; amount: string }[];
}
interface ReconcileResult { checked: number; nowPaid: number; stillUnpaid: number; fixed: { name: string; programme: string }[]; errorCount: number; errors: string[] }
interface Counts { total: number; paid: number; inCheckout: number; unpaid: number; failed: number; refunded: number; free: number; revenue: number }
interface Summary { totals: Counts; previous: Counts | null; today: Counts; currencies: { currency: string; paid: number; amount: number }[] }

type Range = "today" | "7d" | "30d" | "all";
type Filter = "online" | "paid" | "pending" | "failed" | "refunded";

const RANGES: { value: Range; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "7d", label: "Week" },
  { value: "30d", label: "Month" },
  { value: "all", label: "All" },
];
const FILTERS: { value: Filter; label: string }[] = [
  { value: "online", label: "All" },
  { value: "paid", label: "Paid" },
  { value: "pending", label: "Not paid" },
  { value: "failed", label: "Failed" },
  { value: "refunded", label: "Refunded" },
];
const TONE: Record<PaymentStatus, "green" | "amber" | "red" | "neutral" | "blue"> = {
  paid: "green",
  pending: "amber",
  failed: "red",
  refunded: "neutral",
  not_required: "blue",
};
const LABEL: Record<PaymentStatus, string> = { paid: "Paid", pending: "Not paid", failed: "Failed", refunded: "Refunded", not_required: "Free" };

const SURFACE = "min-w-0 rounded-3xl bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-6";
const inr = (v: number) => `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const n = (v: number) => v.toLocaleString("en-IN");
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export default function PaymentsPage() {
  const [status, setStatus] = useState<PayStatus | null>(null);
  const [range, setRange] = useState<Range>("30d");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [filter, setFilter] = useState<Filter>("online");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Enrolment[] | null>(null);
  const [shown, setShown] = useState(50);
  const [error, setError] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<ReconcileResult | null>(null);

  useEffect(() => {
    api<{ data: PayStatus }>("/api/cms/admin/payments/status")
      .then((r) => setStatus(r.data))
      .catch((e) => setError(errorText(e)));
  }, []);

  useEffect(() => {
    api<{ data: Summary }>(`/api/cms/admin/dashboard?range=${range}`)
      .then((r) => setSummary(r.data))
      .catch((e) => setError(errorText(e)));
  }, [range]);

  const load = useCallback(() => {
    const p = new URLSearchParams({ payment: filter, limit: "2000" });
    if (q.trim()) p.set("q", q.trim());
    api<{ data: Enrolment[] }>(`/api/cms/admin/enrolments?${p}`)
      .then((r) => {
        setRows(r.data);
        setShown(50);
      })
      .catch((e) => setError(errorText(e)));
  }, [filter, q]);

  useEffect(() => {
    const t = setTimeout(load, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  const sync = async () => {
    setSyncing(true);
    setError("");
    setSyncResult(null);
    try {
      const r = await api<{ data: ReconcileResult }>("/api/cms/admin/payments/reconcile", json("POST"));
      setSyncResult(r.data);
      // Refresh the tiles, the Razorpay card and the table so fixed rows show as paid.
      load();
      api<{ data: Summary }>(`/api/cms/admin/dashboard?range=${range}`).then((x) => setSummary(x.data)).catch(() => {});
      api<{ data: PayStatus }>("/api/cms/admin/payments/status").then((x) => setStatus(x.data)).catch(() => {});
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSyncing(false);
    }
  };

  const t = summary?.totals;
  const started = t ? t.paid + t.inCheckout + t.unpaid + t.failed + t.refunded : 0;
  const revenue = summary?.currencies.find((c) => c.currency === "INR")?.amount ?? 0;
  const pageTotal = useMemo(() => (rows ?? []).filter((r) => r.payment_status === "paid").reduce((a, r) => a + Number(r.amount ?? 0), 0), [rows]);

  return (
    <>
      <PageHeader
        title="Payments"
        description="Online payments through Razorpay. Amounts are what people paid; Razorpay's fee is deducted at settlement."
        actions={
          status?.configured ? (
            <Button variant="secondary" onClick={sync} disabled={syncing} title="Check Razorpay for payments that didn't sync, and mark those registrations paid">
              {syncing ? "Syncing…" : "Sync with Razorpay"}
            </Button>
          ) : undefined
        }
      />
      {error && (
        <div className="mb-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      {syncResult && (
        <div className="mb-4">
          <Notice tone={syncResult.nowPaid ? "success" : syncResult.errorCount && !syncResult.stillUnpaid ? "error" : "info"}>
            {syncResult.nowPaid > 0 ? (
              <>
                {n(syncResult.nowPaid)} registration{syncResult.nowPaid === 1 ? " was" : "s were"} paid at Razorpay and{" "}
                {syncResult.nowPaid === 1 ? "is" : "are"} now marked paid
                {syncResult.fixed.length ? ` — ${syncResult.fixed.slice(0, 6).map((f) => f.name).join(", ")}${syncResult.fixed.length > 6 ? "…" : ""}` : ""}. Their
                confirmation email and WhatsApp have been sent.
                {syncResult.errorCount ? ` ${n(syncResult.errorCount)} order${syncResult.errorCount === 1 ? "" : "s"} could not be checked — run it again in a moment.` : ""}
              </>
            ) : syncResult.errorCount && !syncResult.stillUnpaid ? (
              `Could not reach Razorpay for ${n(syncResult.errorCount)} order${syncResult.errorCount === 1 ? "" : "s"}. Check the Razorpay keys in the backend and try again.`
            ) : (
              <>
                Checked {n(syncResult.checked)} unpaid registration{syncResult.checked === 1 ? "" : "s"}. None had a captured payment at Razorpay, so nothing changed.
                {syncResult.errorCount ? ` ${n(syncResult.errorCount)} could not be checked — try again in a moment.` : ""}
              </>
            )}
          </Notice>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <section className={SURFACE}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold tracking-tight">Collected</h2>
            <Segmented label="Period" value={range} onChange={setRange} options={RANGES} />
          </div>
          {!t ? (
            <Spinner />
          ) : (
            <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
              {[
                { label: "Revenue", value: inr(revenue), sub: t.paid ? `Avg ${inr(Math.round(revenue / t.paid))}` : "—", grad: "from-[#fff0e6]", dot: "#ff5e00" },
                { label: "Paid", value: n(t.paid), sub: started ? `${Math.round((t.paid / started) * 100)}% of payments started` : "—", grad: "from-[#f1edff]", dot: "#8b7cf6" },
                { label: "Not paid", value: n(t.unpaid + t.inCheckout), sub: t.inCheckout ? `${n(t.inCheckout)} paying right now` : "Left the payment page", grad: "from-[#e8f8ff]", dot: "#5ec8f0" },
                { label: "Failed", value: n(t.failed), sub: t.refunded ? `${n(t.refunded)} refunded` : "Reported by Razorpay", grad: "from-[#ffecec]", dot: "#ef4444" },
              ].map((k) => (
                <div key={k.label} className={cx("rounded-2xl bg-gradient-to-br to-white p-4 ring-1 ring-inset ring-neutral-100", k.grad)}>
                  <p className="flex items-center gap-1.5 text-xs font-medium text-neutral-500">
                    <i className="h-2 w-2 rounded-full" style={{ background: k.dot }} />
                    {k.label}
                  </p>
                  <p className="mt-2 text-3xl font-medium tracking-tight tabular-nums">{k.value}</p>
                  <p className="mt-1 text-xs text-neutral-400">{k.sub}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className={SURFACE}>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold tracking-tight">Razorpay</h2>
            {status && (
              <Badge tone={!status.configured ? "amber" : status.mode === "live" ? "green" : "blue"}>
                {!status.configured ? "Not set up" : status.mode === "live" ? "Live mode" : "Test mode"}
              </Badge>
            )}
          </div>
          {!status ? (
            <Spinner />
          ) : !status.configured ? (
            <div className="mt-4">
              <Notice>Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to the API&apos;s environment in Dokploy and redeploy it.</Notice>
            </div>
          ) : (
            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-neutral-500">Key</dt>
                <dd><code className="rounded-lg bg-[#f1f1f4] px-2 py-0.5 text-xs">{status.keyId}</code></dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-neutral-500">Webhook</dt>
                <dd className={status.webhookConfigured ? "text-green-700" : "text-amber-700"}>{status.webhookConfigured ? "Secret set ✓" : "Not set"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-neutral-500">All time</dt>
                <dd className="text-right font-medium">
                  {status.totals.length ? status.totals.map((x) => `${formatMoney(Number(x.amount), x.currency)} · ${x.paid} paid`).join(", ") : "Nothing yet"}
                </dd>
              </div>
              {status.mode === "test" && <p className="text-xs text-neutral-400">Test mode: no real money moves.</p>}
              <a href="https://dashboard.razorpay.com/app/payments" target="_blank" rel="noreferrer" className="inline-block rounded-full bg-[#f1f1f4] px-4 py-2 text-sm font-medium hover:bg-[#e8e8ee]">
                Open Razorpay dashboard ↗
              </a>
            </dl>
          )}
        </section>
      </div>

      <section className={cx(SURFACE, "mt-4")}>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-semibold tracking-tight">Online payments</h2>
            {rows && (
              <span className="text-sm text-neutral-400">
                {n(rows.length)} shown{pageTotal ? ` · ${inr(pageTotal)} paid` : ""}
              </span>
            )}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Segmented label="Payment status" value={filter} onChange={setFilter} options={FILTERS} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, phone…" aria-label="Search payments" className={cx(inputClass, "sm:w-60")} />
          </div>
        </div>

        {!rows ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <p className="py-12 text-center text-sm text-neutral-400">No payments here yet.</p>
        ) : (
          <div className="-mx-5 mt-4 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-neutral-400">
                  <th className="py-2 pr-3 font-semibold">Person</th>
                  <th className="px-3 py-2 font-semibold">Programme</th>
                  <th className="px-3 py-2 text-right font-semibold">Amount</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Razorpay</th>
                  <th className="py-2 pl-3 text-right font-semibold">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {rows.slice(0, shown).map((r) => (
                  <tr key={r.id}>
                    <td className="max-w-[220px] py-3 pr-3">
                      <span className="block truncate font-medium">{r.name}</span>
                      <span className="block truncate text-xs text-neutral-400">{r.email}</span>
                    </td>
                    <td className="max-w-[240px] truncate px-3 py-3 text-neutral-600">{r.programme_title}</td>
                    <td className="px-3 py-3 text-right font-medium tabular-nums">{r.amount ? formatMoney(Number(r.amount), r.currency ?? "INR") : "—"}</td>
                    <td className="px-3 py-3"><Badge tone={TONE[r.payment_status]}>{LABEL[r.payment_status]}</Badge></td>
                    <td className="px-3 py-3 text-xs">
                      {r.payment_reference ? (
                        <a href={`https://dashboard.razorpay.com/app/payments/${encodeURIComponent(r.payment_reference)}`} target="_blank" rel="noreferrer" className="font-mono text-[#c74a00] hover:underline">
                          {r.payment_reference}
                        </a>
                      ) : (
                        <span className="font-mono text-neutral-400">{r.razorpay_order_id ?? "—"}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-3 pl-3 text-right text-neutral-500">{when(r.paid_at ?? r.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows && rows.length > shown && (
          <div className="mt-4 text-center">
            <button type="button" onClick={() => setShown((v) => v + 100)} className="rounded-full bg-[#f1f1f4] px-5 py-2 text-sm font-medium hover:bg-[#e8e8ee]">
              Show more ({n(rows.length - shown)} left)
            </button>
          </div>
        )}
        <p className="mt-4 text-xs text-neutral-400">
          To change a payment by hand (for example after a refund), open it in{" "}
          <Link href="/enrolments" className="underline">Registrations</Link>.
        </p>
      </section>
    </>
  );
}
