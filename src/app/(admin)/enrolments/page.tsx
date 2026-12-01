"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errorText, json } from "@/lib/api";
import { formatMoney, PAYMENT_LABEL, STATUS_LABEL, type EmailStatus, type Enrolment, type EnrolmentStatus, type PaymentStatus } from "@/lib/types";
import { PageHeader, useAdmin } from "@/components/AdminShell";
import { Badge, Button, cx, inputClass, Notice, Spinner } from "@/components/ui";

const STATUS_TONE: Record<EnrolmentStatus, "brand" | "blue" | "green" | "neutral"> = {
  new: "brand",
  contacted: "blue",
  enrolled: "green",
  not_interested: "neutral",
};
const PAY_TONE: Record<PaymentStatus, "neutral" | "amber" | "green" | "red"> = {
  not_required: "neutral",
  pending: "amber",
  paid: "green",
  failed: "red",
  refunded: "neutral",
};

function toCsv(rows: Enrolment[]): string {
  const cols: (keyof Enrolment)[] = [
    "created_at", "programme_title", "name", "email", "whatsapp", "profession", "city", "status", "notes",
    "amount", "currency", "payment_status", "payment_reference", "utm_source", "utm_medium", "utm_campaign",
  ];
  const esc = (v: unknown) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@]/.test(s) && !/^\+\d+$/.test(s)) s = `'${s}`; // no spreadsheet formulas
    return `"${s.replace(/"/g, '""')}"`;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\r\n");
}

export default function EnrolmentsPage() {
  const { refreshCounts } = useAdmin();
  const [rows, setRows] = useState<Enrolment[] | null>(null);
  const [status, setStatus] = useState<"" | EnrolmentStatus>("");
  const [programme, setProgramme] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [allProgrammes, setAllProgrammes] = useState<{ key: string; title: string }[]>([]);

  // A search from the top bar arrives as ?q= (read after navigation has updated the URL),
  // or as an "admin-search" event when already on this page.
  useEffect(() => {
    const t = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const v = params.get("q");
      if (v) setQ(v);
      const p = params.get("programme");
      if (p) setProgramme(p);
    }, 0);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    const onSearch = (e: Event) => setQ((e as CustomEvent<string>).detail);
    window.addEventListener("admin-search", onSearch);
    return () => window.removeEventListener("admin-search", onSearch);
  }, []);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ limit: "2000" });
    if (status) params.set("status", status);
    if (programme) params.set("programme", programme);
    if (q.trim()) params.set("q", q.trim());
    try {
      const res = await api<{ data: Enrolment[] }>(`/api/cms/admin/enrolments?${params}`);
      setRows(res.data);
    } catch (e) {
      setError(errorText(e));
    }
  }, [status, programme, q]);

  useEffect(() => {
    const t = setTimeout(load, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  // Programme filter options come from every enrolment, not just the filtered ones.
  useEffect(() => {
    api<{ data: Enrolment[] }>("/api/cms/admin/enrolments?limit=5000")
      .then((r) => {
        const seen = new Map<string, string>();
        r.data.forEach((e) => seen.set(e.programme_key, e.programme_title));
        setAllProgrammes([...seen].map(([key, title]) => ({ key, title })));
      })
      .catch(() => {});
  }, []);

  const unseenHere = useMemo(() => (rows ?? []).filter((r) => !r.seen_at).length, [rows]);

  const update = async (r: Enrolment, patch: { status?: EnrolmentStatus; notes?: string; paymentStatus?: PaymentStatus; paymentReference?: string }) => {
    try {
      await api(`/api/cms/admin/enrolments/${r.id}`, json("PATCH", patch));
      await load();
      refreshCounts();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const markAllSeen = async () => {
    await api("/api/cms/admin/enrolments/mark-seen", json("POST")).catch((e) => setError(errorText(e)));
    await load();
    refreshCounts();
  };

  const remove = async (r: Enrolment) => {
    if (!window.confirm(`Delete the enrolment from ${r.name}? This cannot be undone.`)) return;
    await api(`/api/cms/admin/enrolments/${r.id}`, json("DELETE")).catch((e) => setError(errorText(e)));
    await load();
    refreshCounts();
  };

  const exportCsv = () => {
    if (!rows?.length) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + toCsv(rows)], { type: "text/csv;charset=utf-8" }));
    a.download = `edutou-enrolments-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <PageHeader
        title="Registrations"
        description="Everyone who enrolled from edutou.in/enroll. Unread ones are highlighted until you open them."
        actions={
          <>
            <Button variant="secondary" disabled={!unseenHere} onClick={markAllSeen}>Mark all as seen</Button>
            <Button variant="secondary" disabled={!rows?.length} onClick={exportCsv}>Export CSV</Button>
          </>
        }
      />
      {error && <div className="mb-4"><Notice tone="error">{error}</Notice></div>}

      <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_1fr_1.5fr]">
        <select value={status} onChange={(e) => setStatus(e.target.value as "" | EnrolmentStatus)} className={inputClass} aria-label="Filter by status">
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select value={programme} onChange={(e) => setProgramme(e.target.value)} className={inputClass} aria-label="Filter by programme">
          <option value="">All programmes</option>
          {allProgrammes.map((p) => <option key={p.key} value={p.key}>{p.title}</option>)}
        </select>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, phone or city" className={inputClass} />
      </div>

      {!rows ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-10 text-center text-sm text-neutral-500">No enrolments match.</div>
      ) : (
        <div className="overflow-hidden rounded-3xl bg-white shadow-sm">
          <p className="border-b border-neutral-100 px-4 py-2 text-xs text-neutral-500">{rows.length} enrolment{rows.length === 1 ? "" : "s"}</p>
          <ul className="divide-y divide-neutral-100">
            {rows.map((r) => {
              const isOpen = open === r.id;
              return (
                <li key={r.id} className={cx(!r.seen_at && "bg-orange-50/60")}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(isOpen ? null : r.id);
                      if (!r.seen_at) update(r, {});
                    }}
                    className="flex w-full flex-col gap-1 px-4 py-3 text-left sm:flex-row sm:items-center sm:gap-4"
                    aria-expanded={isOpen}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-1.5 font-medium">
                        {r.name}
                        {!r.seen_at && <Badge tone="red">Unread</Badge>}
                        <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>
                        {r.payment_status !== "not_required" && <Badge tone={PAY_TONE[r.payment_status]}>Payment: {PAYMENT_LABEL[r.payment_status]}</Badge>}
                        {r.confirmation_email && r.confirmation_email !== "sent" && (
                          <Badge tone={r.confirmation_email === "failed" ? "red" : "amber"}>Email {r.confirmation_email === "failed" ? "failed" : "pending"}</Badge>
                        )}
                      </p>
                      <p className="truncate text-sm text-neutral-500">{r.programme_title}</p>
                    </div>
                    <div className="text-sm text-neutral-600 sm:text-right">
                      <p>{r.whatsapp}</p>
                      <p className="text-xs text-neutral-400">{new Date(r.created_at).toLocaleString()}</p>
                    </div>
                  </button>
                  {isOpen && <EnrolmentDetail r={r} onUpdate={(p) => update(r, p)} onDelete={() => remove(r)} onReload={load} />}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}

const EMAIL_LABEL: Record<EmailStatus, string> = { pending: "Waiting to send", sending: "Sending", sent: "Sent", failed: "Failed" };
const EMAIL_TONE: Record<EmailStatus, "amber" | "green" | "red"> = { pending: "amber", sending: "amber", sent: "green", failed: "red" };

function EmailRow({ label, status }: { label: string; status: EmailStatus | null }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-neutral-600">{label}</span>
      {status ? <Badge tone={EMAIL_TONE[status]}>{EMAIL_LABEL[status]}</Badge> : <Badge>Not sent</Badge>}
    </div>
  );
}

function EnrolmentDetail({
  r,
  onUpdate,
  onDelete,
  onReload,
}: {
  r: Enrolment;
  onUpdate: (p: { status?: EnrolmentStatus; notes?: string; paymentStatus?: PaymentStatus; paymentReference?: string }) => void;
  onDelete: () => void;
  onReload: () => void;
}) {
  const [notes, setNotes] = useState(r.notes);
  const [ref, setRef] = useState(r.payment_reference ?? "");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const wa = `https://wa.me/${r.whatsapp.replace(/\D/g, "")}`;

  const resend = async (kinds: ("confirmation" | "team")[]) => {
    setBusy("resend");
    setMsg("");
    try {
      await api(`/api/cms/admin/enrolments/${r.id}/resend-email`, json("POST", { kinds }));
      setMsg("Email queued and sent.");
      onReload();
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy("");
    }
  };

  const sendWhatsApp = async () => {
    setBusy("wa");
    try {
      const res = await api<{ data: { url: string } }>(`/api/cms/admin/enrolments/${r.id}/whatsapp`);
      window.open(res.data.url, "_blank", "noopener,noreferrer");
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="grid gap-4 border-t border-neutral-100 bg-neutral-50 px-4 py-4 text-sm lg:grid-cols-3">
      <dl className="space-y-1.5">
        <div><dt className="text-xs text-neutral-500">Email</dt><dd><a href={`mailto:${r.email}`} className="underline">{r.email}</a></dd></div>
        <div><dt className="text-xs text-neutral-500">WhatsApp</dt><dd><a href={wa} target="_blank" rel="noreferrer" className="underline">{r.whatsapp}</a></dd></div>
        <div><dt className="text-xs text-neutral-500">Profession · City</dt><dd>{r.profession} · {r.city}</dd></div>
        <div><dt className="text-xs text-neutral-500">Source</dt><dd>{[r.utm_source, r.utm_medium, r.utm_campaign].filter(Boolean).join(" / ") || "Direct"}</dd></div>
        <div className="space-y-1.5 pt-2">
          <dt className="text-xs text-neutral-500">Emails</dt>
          <EmailRow label="Confirmation" status={r.confirmation_email} />
          <EmailRow label="Team notification" status={r.team_email} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-neutral-600">WhatsApp</span>
            <Badge tone={r.whatsapp_status === "sent" ? "green" : r.whatsapp_status === "failed" ? "red" : r.whatsapp_status ? "amber" : "neutral"}>
              {r.whatsapp_status === "sent" ? "Sent" : r.whatsapp_status === "pending" || r.whatsapp_status === "sending" ? "Waiting" : r.whatsapp_status === "not_on_whatsapp" ? "Not on WhatsApp" : r.whatsapp_status === "failed" ? "Failed" : r.whatsapp_status === "skipped" ? "Skipped" : "Not queued"}
            </Badge>
          </div>
          {r.email_error && r.confirmation_email !== "sent" && <p className="text-xs text-red-600">{r.email_error}</p>}
          <div className="flex flex-wrap gap-1.5 pt-1">
            <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => resend(["confirmation"])}>
              {busy === "resend" ? "Sending…" : "Resend confirmation"}
            </Button>
            <Button size="sm" className="bg-[#25D366] hover:bg-[#1ebe5a]" disabled={!!busy} onClick={sendWhatsApp}>
              Send WhatsApp
            </Button>
          </div>
          {msg && <p className="text-xs text-neutral-600">{msg}</p>}
        </div>
      </dl>
      <div className="space-y-2">
        <label className="block text-xs text-neutral-500">Status</label>
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(STATUS_LABEL) as EnrolmentStatus[]).map((s) => (
            <button key={s} type="button" onClick={() => onUpdate({ status: s })} className={cx("rounded-full px-3 py-1 text-xs font-medium ring-1", r.status === s ? "bg-neutral-900 text-white ring-neutral-900" : "bg-white text-neutral-700 ring-neutral-300")}>
              {STATUS_LABEL[s]}
            </button>
          ))}
        </div>
        <label className="block pt-2 text-xs text-neutral-500" htmlFor={`notes-${r.id}`}>Notes</label>
        <textarea id={`notes-${r.id}`} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputClass} />
        <Button size="sm" variant="secondary" disabled={notes === r.notes} onClick={() => onUpdate({ notes })}>Save notes</Button>
      </div>
      <div className="space-y-2">
        <p className="text-xs text-neutral-500">
          Payment {r.amount ? `· ${formatMoney(Number(r.amount), r.currency ?? "INR")}` : ""}
          {r.payment_provider === "razorpay" && " · Razorpay"}
        </p>
        {r.razorpay_order_id && <p className="break-all text-xs text-neutral-500">Order {r.razorpay_order_id}</p>}
        <select value={r.payment_status} onChange={(e) => onUpdate({ paymentStatus: e.target.value as PaymentStatus })} className={inputClass} aria-label="Payment status">
          {Object.entries(PAYMENT_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Payment reference (Razorpay payment id or receipt no.)" className={inputClass} />
        <div className="flex justify-between">
          <Button size="sm" variant="secondary" disabled={ref === (r.payment_reference ?? "")} onClick={() => onUpdate({ paymentReference: ref })}>Save reference</Button>
          <Button size="sm" variant="danger" onClick={onDelete}>Delete</Button>
        </div>
      </div>
    </div>
  );
}
