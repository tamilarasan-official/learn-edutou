"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, API_URL, errorText, json, SITE_URL } from "@/lib/api";
import { PageHeader } from "@/components/AdminShell";
import { Badge, Button, cx, inputClass, Notice, Segmented, Spinner } from "@/components/ui";
import { Templates, type Template } from "./templates";

interface Dash { total: number; valid: number; revoked: number; generated: number; published: number; emails_sent: number; emails_pending: number; emails_failed: number; checks: number; templates: number }
interface Insight {
  course: string;
  code: string;
  total: number;
  valid: number;
  revoked: number;
  generated: number;
  notGenerated: number;
  published: number;
  emailed: number;
  emailsPending: number;
  emailsFailed: number;
  verifications: number;
  checked: number;
  lastIssued: string | null;
}

interface Certificate {
  id: string;
  certificateId: string;
  name: string;
  courseCode: string;
  courseName: string;
  issuedOn: string | null;
  status: "valid" | "revoked";
  programType?: string | null;
  participantEmail: string;
  programDate: string | null;
  hasPdf: boolean;
  published: boolean;
  emailStatus: "none" | "pending" | "sent" | "failed";
  verifyCount: number;
  lastVerifiedAt: string | null;
  createdAt: string;
}
interface Stats { total: number; valid: number; revoked: number; checks: number; checked: number; checks7d: number }
interface ListResponse { data: Certificate[]; total: number; stats: Stats; courses: { code: string; name: string; n: number }[] }
interface Format {
  id: string;
  key: string;
  label: string;
  prefix: string;
  includeYear: boolean;
  year: number;
  separator: string;
  seqPadding: number;
  nextSeq: number;
  nextId: string;
}

type Row = { certificateId: string; name: string; email: string; courseCode: string; courseName: string; issuedOn: string; programDate: string };
type StatusFilter = "all" | "valid" | "revoked";

const SURFACE = "min-w-0 rounded-3xl bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-6";
const PAGE = 100;
const n = (v: number) => v.toLocaleString("en-IN");
const day = (iso: string | null) =>
  iso ? new Date(iso.length === 10 ? `${iso}T00:00:00+05:30` : iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "—";
const ago = (iso: string | null) => {
  if (!iso) return "";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 60) return `${Math.max(m, 1)} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
};

// ---------------------------------------------------------------------------
// Reading a CSV file or cells pasted from Excel / Google Sheets
// ---------------------------------------------------------------------------

function splitLine(line: string, sep: string): string[] {
  if (sep === "\t") return line.split("\t");
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

type Person = { name: string; email: string };

const HEADER_WORDS = new Set(["name", "fullname", "participant", "participantname", "participants", "participantemail", "email", "emailaddress", "studentname", "student", "learner", "holder", "holdername"]);
const EMAIL_RE = /\S+@\S+\.\S+/;
const normHead = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

/**
 * Pull participant names (and optional emails) out of a pasted sheet, CSV or
 * Excel. A single column of names works on its own; a Name / Email header row is
 * detected and skipped when present.
 */
function parseParticipants(raw: string): Person[] {
  const lines = raw.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
  const first = splitLine(lines[0], sep).map((c) => c.trim());
  const hasHeader = first.some((c) => HEADER_WORDS.has(normHead(c)));
  let nameIdx = 0;
  let emailIdx = -1;
  if (hasHeader) {
    emailIdx = first.findIndex((c) => normHead(c).includes("email") || normHead(c).includes("mail"));
    nameIdx = first.findIndex((c, i) => i !== emailIdx && normHead(c).includes("name"));
    if (nameIdx < 0) nameIdx = first.findIndex((_, i) => i !== emailIdx);
    if (nameIdx < 0) nameIdx = 0;
  }
  const out: Person[] = [];
  for (const line of hasHeader ? lines.slice(1) : lines) {
    const cells = splitLine(line, sep).map((c) => c.trim());
    let name = (cells[nameIdx] ?? "").trim();
    let email = emailIdx >= 0 ? (cells[emailIdx] ?? "").trim() : "";
    // Without an email column, take any cell that looks like an address as the email.
    if (!email) email = cells.find((c) => EMAIL_RE.test(c)) ?? "";
    if (name && name === email) name = cells.find((c) => c && c !== email) ?? "";
    if (name && !EMAIL_RE.test(name)) out.push({ name, email });
  }
  return out;
}

// ---------------------------------------------------------------------------

export default function CertificatesPage() {
  const [list, setList] = useState<ListResponse | null>(null);
  const [extra, setExtra] = useState<Certificate[]>([]);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [course, setCourse] = useState("");
  const [error, setError] = useState("");
  const [formats, setFormats] = useState<Format[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [dash, setDash] = useState<Dash | null>(null);
  const [insights, setInsights] = useState<Insight[] | null>(null);
  const [tplId, setTplId] = useState("");
  const [bulk, setBulk] = useState<{ busy?: string; msg?: string }>({});

  const loadFormats = useCallback(() => {
    api<{ data: Format[] }>("/api/cms/admin/certificates/id-formats").then((r) => setFormats(r.data)).catch(() => {});
  }, []);
  const loadTemplates = useCallback(() => {
    api<{ data: Template[] }>("/api/cms/admin/certificate-templates")
      .then((r) => {
        setTemplates(r.data);
        setTplId((cur) => cur || (r.data[0]?.id ?? ""));
      })
      .catch(() => {});
  }, []);
  const loadDash = useCallback(() => {
    api<{ data: Dash }>("/api/cms/admin/certificates/dashboard").then((r) => setDash(r.data)).catch(() => {});
    api<{ data: Insight[] }>("/api/cms/admin/certificates/insights").then((r) => setInsights(r.data)).catch(() => {});
  }, []);
  useEffect(() => {
    loadFormats();
    loadTemplates();
    loadDash();
  }, [loadFormats, loadTemplates, loadDash]);

  const query = useMemo(() => {
    const p = new URLSearchParams({ limit: String(PAGE) });
    if (q.trim()) p.set("q", q.trim());
    if (status !== "all") p.set("status", status);
    if (course) p.set("course", course);
    return p;
  }, [q, status, course]);

  const load = useCallback(() => {
    api<ListResponse>(`/api/cms/admin/certificates?${query}`)
      .then((r) => {
        setList(r);
        setExtra([]);
        setError("");
      })
      .catch((e) => setError(errorText(e)));
  }, [query]);

  useEffect(() => {
    const t = setTimeout(load, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  const more = () => {
    const p = new URLSearchParams(query);
    p.set("offset", String((list?.data.length ?? 0) + extra.length));
    api<ListResponse>(`/api/cms/admin/certificates?${p}`)
      .then((r) => setExtra((x) => [...x, ...r.data]))
      .catch((e) => setError(errorText(e)));
  };

  const rows = list ? [...list.data, ...extra] : null;
  const reload = () => {
    load();
    loadDash();
  };

  const generateMatching = async () => {
    setBulk({ busy: "gen" });
    try {
      const body: Record<string, unknown> = {};
      if (tplId) body.templateId = tplId;
      if (q.trim()) body.q = q.trim();
      if (status !== "all") body.status = status;
      if (course) body.course = course;
      const r = await api<{ data: { generated: number; matched: number; errorCount: number } }>("/api/cms/admin/certificates/generate-matching", json("POST", body));
      setBulk({ msg: r.data.matched ? `Generated ${n(r.data.generated)} of ${n(r.data.matched)} matching certificate${r.data.matched === 1 ? "" : "s"}${r.data.errorCount ? ` (${n(r.data.errorCount)} failed)` : ""}.` : "Nothing to generate — all matching certificates already have a PDF." });
      reload();
    } catch (e) {
      setBulk({ msg: errorText(e) });
    }
  };

  // Shown certificates that can be emailed: generated, with an address.
  const emailableAll = (rows ?? []).filter((r) => r.hasPdf && r.participantEmail);
  const emailable = { all: emailableAll, unsent: emailableAll.filter((r) => r.emailStatus !== "sent" && r.emailStatus !== "pending") };

  const emailShown = async (targets: Certificate[], resend: boolean) => {
    if (!targets.length) return;
    const what = resend ? `Resend the certificate email to all ${n(targets.length)} shown participants (including those already sent)?` : `Email ${n(targets.length)} participant${targets.length === 1 ? "" : "s"} their private certificate link?`;
    if (!window.confirm(`${what}\n\nEach person gets a link that opens only their own certificate. Certificates are published so the links work.`)) return;
    setBulk({ busy: "mail" });
    try {
      const r = await api<{ data: { queued: number; skippedCount: number } }>("/api/cms/admin/certificates/email-batch", json("POST", { ids: targets.map((t) => t.id), attach: false }));
      setBulk({ msg: `Queued ${n(r.data.queued)} email${r.data.queued === 1 ? "" : "s"}${r.data.skippedCount ? ` · ${n(r.data.skippedCount)} skipped` : ""}. Status updates below in a few seconds.` });
      reload();
      setTimeout(reload, 5000);
    } catch (e) {
      setBulk({ msg: errorText(e) });
    }
  };

  const downloadZip = async () => {
    const ids = (rows ?? []).filter((r) => r.hasPdf).map((r) => r.id);
    if (!ids.length) {
      setBulk({ msg: "No generated certificates are shown to download. Generate them first." });
      return;
    }
    setBulk({ busy: "zip" });
    try {
      const res = await fetch(`${API_URL}/api/cms/admin/certificates/download-zip`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) });
      if (!res.ok) throw new Error("Could not build the ZIP.");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = "certificates.zip";
      a.click();
      URL.revokeObjectURL(url);
      setBulk({ msg: `Downloaded ${n(ids.length)} certificate${ids.length === 1 ? "" : "s"}.` });
    } catch (e) {
      setBulk({ msg: errorText(e) });
    }
  };

  return (
    <>
      <PageHeader
        title="Certificates"
        description="Upload the IDs of every certificate you issue. Anyone can then check an ID on edutou.in/verify-certificate (the QR code on the certificate opens the same page)."
        actions={
          <a href={`${SITE_URL}/verify-certificate`} target="_blank" rel="noreferrer" className="inline-flex items-center rounded-full border border-[#ff5e00] bg-white px-5 py-2.5 text-sm font-medium text-[#c74a00] hover:bg-orange-50">
            Open verify page ↗
          </a>
        }
      />
      {error && (
        <div className="mb-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Certificates", value: dash ? n(dash.total) : "—", sub: dash ? `${n(dash.templates)} template${dash.templates === 1 ? "" : "s"}` : "", grad: "from-[#fff0e6]", dot: "#ff5e00" },
          { label: "Generated", value: dash ? n(dash.generated) : "—", sub: dash ? `${n(dash.published)} published` : "", grad: "from-[#e9f9ef]", dot: "#22c55e" },
          { label: "Emails sent", value: dash ? n(dash.emails_sent) : "—", sub: dash ? `${n(dash.emails_pending)} pending · ${n(dash.emails_failed)} failed` : "", grad: "from-[#f1edff]", dot: "#8b7cf6" },
          { label: "Checked on the site", value: dash ? n(dash.checks) : "—", sub: dash ? `${n(dash.valid)} valid · ${n(dash.revoked)} revoked` : "", grad: "from-[#e8f8ff]", dot: "#5ec8f0" },
        ].map((k) => (
          <div key={k.label} className={cx("min-w-0 rounded-3xl bg-gradient-to-br to-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]", k.grad)}>
            <p className="flex items-center gap-1.5 text-xs font-medium text-neutral-500">
              <i className="h-2 w-2 rounded-full" style={{ background: k.dot }} />
              {k.label}
            </p>
            <p className="mt-2 text-3xl font-medium tracking-tight tabular-nums">{k.value}</p>
            <p className="mt-1 truncate text-xs text-neutral-400">{k.sub}</p>
          </div>
        ))}
      </div>

      <CourseInsights insights={insights} />

      <Templates templates={templates} onChange={loadTemplates} />

      <BulkGenerate templates={templates} courses={list?.courses ?? []} formats={formats} onDone={reload} />

      <IdFormats formats={formats} onChange={loadFormats} />

      <section className={cx(SURFACE, "mt-4")}>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-semibold tracking-tight">All certificates</h2>
            {list && <span className="text-sm text-neutral-400">{n(list.total)} found</span>}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Segmented
              label="Status"
              value={status}
              onChange={setStatus}
              options={[
                { value: "all", label: "All" },
                { value: "valid", label: "Valid" },
                { value: "revoked", label: "Revoked" },
              ]}
            />
            {list && list.courses.length > 1 && (
              <select value={course} onChange={(e) => setCourse(e.target.value)} aria-label="Course" className={cx(inputClass, "sm:w-44")}>
                <option value="">All courses</option>
                {list.courses.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} ({c.n})
                  </option>
                ))}
              </select>
            )}
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search ID, name, course…" aria-label="Search certificates" className={cx(inputClass, "sm:w-60")} />
          </div>
        </div>

        {/* Bulk: pick a template, generate everyone matching the filters above, or download the shown PDFs */}
        <div className="mt-3 flex flex-col gap-2 rounded-2xl bg-[#f7f7f9] p-3 sm:flex-row sm:items-center">
          {templates.length > 0 && (
            <label className="flex items-center gap-2 text-sm text-neutral-600">
              <span className="shrink-0">Template</span>
              <select value={tplId} onChange={(e) => setTplId(e.target.value)} aria-label="Template" className={cx(inputClass, "py-1.5 sm:w-52")}>
                <option value="">Plain (no template)</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" disabled={!!bulk.busy} onClick={generateMatching}>
              {bulk.busy === "gen" ? "Generating…" : `Generate all matching${list ? ` (${n(list.total)})` : ""}`}
            </Button>
            <Button variant="ghost" disabled={!!bulk.busy} onClick={downloadZip}>
              {bulk.busy === "zip" ? "Zipping…" : "Download shown (ZIP)"}
            </Button>
            <Button variant="ghost" disabled={!!bulk.busy || emailable.unsent.length === 0} onClick={() => emailShown(emailable.unsent, false)}>
              {bulk.busy === "mail" ? "Sending…" : `Email unsent (${n(emailable.unsent.length)})`}
            </Button>
            <Button variant="ghost" disabled={!!bulk.busy || emailable.all.length === 0} onClick={() => emailShown(emailable.all, true)}>
              {`Resend all shown (${n(emailable.all.length)})`}
            </Button>
          </div>
          {bulk.msg && <span className="text-sm text-neutral-500 sm:ml-auto">{bulk.msg}</span>}
        </div>

        {!rows ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <p className="py-12 text-center text-sm text-neutral-400">{q || status !== "all" || course ? "No certificates match." : "No certificates yet. Upload your list above."}</p>
        ) : (
          <>
            <div className="-mx-5 mt-4 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
              <table className="w-full min-w-[860px] text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-neutral-400">
                    <th className="py-2 pr-3 font-semibold">Certificate ID</th>
                    <th className="px-3 py-2 font-semibold">Name</th>
                    <th className="px-3 py-2 font-semibold">Course</th>
                    <th className="px-3 py-2 font-semibold">Issued</th>
                    <th className="px-3 py-2 font-semibold">Checked</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 font-semibold">File</th>
                    <th className="px-3 py-2 font-semibold">Email</th>
                    <th className="py-2 pl-3" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <CertRow key={c.id} c={c} templateId={tplId} onChanged={reload} onError={setError} />
                  ))}
                </tbody>
              </table>
            </div>
            {list && rows.length < list.total && (
              <div className="mt-4 text-center">
                <Button variant="secondary" onClick={more}>
                  Show more ({n(list.total - rows.length)} left)
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      {/* Deploy marker: if you can see this line, the Admin is running the latest build. */}
      <p className="mt-6 text-center text-xs text-neutral-300">Certificates build: date tags in text · 2026-12-17e</p>
    </>
  );
}

// ---------------------------------------------------------------------------
// Bulk certificate generation (the structured wizard)
// ---------------------------------------------------------------------------

function StepCard({ num, title, hint, children }: { num: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-neutral-200 p-4">
      <div className="flex items-baseline gap-3">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#ff5e00] text-xs font-semibold text-white">{num}</span>
        <div>
          <h3 className="text-sm font-semibold tracking-tight">{title}</h3>
          {hint && <p className="text-xs text-neutral-400">{hint}</p>}
        </div>
      </div>
      <div className="mt-3 sm:pl-9">{children}</div>
    </div>
  );
}

/**
 * The admin picks an uploaded template, enters the course name and a base
 * certificate ID, uploads a file of participant names, enters the two dates,
 * and clicks Generate — the backend creates and renders one certificate per
 * participant with a unique ID, saved into the certificate records.
 */
function BulkGenerate({
  templates,
  courses,
  formats,
  onDone,
}: {
  templates: Template[];
  courses: { code: string; name: string }[];
  formats: Format[];
  onDone: () => void;
}) {
  const [templateId, setTemplateId] = useState("");
  // Course: pick an existing one, or "__new__" to type a new course name.
  const [courseSel, setCourseSel] = useState("");
  const [newCourse, setNewCourse] = useState("");
  // Short code printed as "Course Code" on the certificate (not the full name).
  const [courseCode, setCourseCode] = useState("");
  // Certificate ID: a saved format (preferred, sequential) or a manual base.
  const [programType, setProgramType] = useState("");
  const [certId, setCertId] = useState("");
  const [description, setDescription] = useState("");
  const descRef = useRef<HTMLTextAreaElement>(null);
  // Drop a tag like {programme_date} in at the cursor; it's filled with the
  // chosen date (e.g. "14 December 2026") on every certificate.
  const insertTag = (tag: string) => {
    const el = descRef.current;
    const at = el ? el.selectionStart : description.length;
    const end = el ? el.selectionEnd : description.length;
    const next = description.slice(0, at) + tag + description.slice(end);
    setDescription(next);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(at + tag.length, at + tag.length);
    });
  };
  const [nameScale, setNameScale] = useState(1);
  const [issuedOn, setIssuedOn] = useState("");
  const [programDate, setProgramDate] = useState("");
  const [raw, setRaw] = useState("");
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ generated: number; emailed?: number; noEmail?: number; total: number; duplicatesSkipped: number; errorCount: number; errors: string[] } | null>(null);
  // Off by default so test runs never email real people.
  const [sendEmail, setSendEmail] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const people = useMemo(() => parseParticipants(raw), [raw]);
  const selectedCourse = courses.find((c) => c.code === courseSel);
  const courseName = courseSel === "__new__" ? newCourse.trim() : (selectedCourse?.name ?? "");
  const selectedFormat = formats.find((f) => f.key === programType);
  // IDs come from a format when chosen, otherwise from the manual base.
  const hasId = formats.length > 0 ? !!programType : certId.trim().length > 0;
  const idBase = certId.trim() ? certId.trim().toUpperCase().replace(/\s+/g, "") : "EDUFSF0101";
  const ready = !!templateId && courseName.length > 0 && courseCode.trim().length > 0 && hasId && !!issuedOn && !!programDate && people.length > 0;

  const readFile = (f: File | undefined) => {
    if (!f) return;
    setError("");
    setResult(null);
    if (/\.(xlsx|xlsm|xls)$/i.test(f.name)) {
      loadXLSX()
        .then((XLSX) =>
          f.arrayBuffer().then((buf) => {
            const wb = XLSX.read(buf, { type: "array", cellDates: true });
            const ws = wb.Sheets[wb.SheetNames[0]];
            if (!ws) throw new Error("empty");
            setRaw(XLSX.utils.sheet_to_csv(ws, { FS: "\t", dateNF: "yyyy-mm-dd" }));
            setFileName(f.name);
          }),
        )
        .catch(() => setError("Couldn't read that Excel file. Save it as CSV (File → Save As → CSV), or paste the names below."));
      return;
    }
    f.text().then((t) => {
      setRaw(t);
      setFileName(f.name);
    });
  };

  const preview = async () => {
    if (!templateId) return;
    setPreviewing(true);
    setError("");
    try {
      const res = await fetch(`${API_URL}/api/cms/admin/certificate-templates/${templateId}/preview`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description: description.trim(), nameScale, issuedOn, programDate, courseName, courseCode: courseCode.trim() }),
      });
      if (!res.ok) throw new Error("preview");
      window.open(URL.createObjectURL(await res.blob()), "_blank");
    } catch {
      setError("Couldn't open a preview for that template.");
    } finally {
      setPreviewing(false);
    }
  };

  const generate = async () => {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const r = await api<{ data: { generated: number; total: number; duplicatesSkipped: number; errorCount: number; errors: string[] } }>(
        "/api/cms/admin/certificates/bulk-generate",
        json("POST", {
          templateId,
          courseName,
          courseCode: courseCode.trim(),
          programType: formats.length > 0 ? programType : "",
          certificateId: formats.length > 0 ? "" : certId,
          description: description.trim(),
          nameScale,
          sendEmail,
          issuedOn,
          programDate,
          participants: people,
        }),
      );
      setResult(r.data);
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={cx(SURFACE, "mt-4")}>
      <h2 className="text-lg font-semibold tracking-tight">Bulk certificate generation</h2>
      <p className="mt-1 text-sm text-neutral-500">
        Choose a template, pick the course and certificate ID format, add the dates, upload a file of participant names, then generate one certificate per participant. Each participant gets the next certificate ID in order (+1 each).
      </p>

      <div className="mt-4 space-y-3">
        <StepCard num={1} title="Choose certificate template" hint="Pick an uploaded template and preview how it looks.">
          {templates.length === 0 ? (
            <Notice tone="info">No templates yet — upload one in the Certificate template section above.</Notice>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} aria-label="Certificate template" className={cx(inputClass, "sm:w-72")}>
                <option value="">Select a template…</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <Button variant="secondary" disabled={!templateId || previewing} onClick={preview}>
                {previewing ? "Opening…" : "Preview"}
              </Button>
            </div>
          )}
        </StepCard>

        <StepCard num={2} title="Enter course details">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm text-neutral-500">
              <span>Course name *</span>
              <select
                value={courseSel}
                onChange={(e) => {
                  const v = e.target.value;
                  setCourseSel(v);
                  const c = courses.find((x) => x.code === v);
                  setCourseCode(c ? c.code : "");
                }}
                aria-label="Course name"
                className={inputClass}
              >
                <option value="">Select a course…</option>
                {courses.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
                <option value="__new__">➕ New course…</option>
              </select>
              {courseSel === "__new__" && (
                <input value={newCourse} onChange={(e) => setNewCourse(e.target.value)} placeholder="e.g. Full Stack Foundations" aria-label="New course name" className={cx(inputClass, "mt-1")} />
              )}
            </label>
            <label className="flex flex-col gap-1 text-sm text-neutral-500">
              <span>Course code *</span>
              <input
                value={courseCode}
                onChange={(e) => setCourseCode(e.target.value)}
                placeholder="e.g. FPWOW01"
                aria-label="Course code"
                className={cx(inputClass, "uppercase placeholder:normal-case")}
              />
              <span className="text-xs text-neutral-400">The short code printed as “Course Code” on the certificate — keep it short so it fits.</span>
            </label>
            <label className="flex flex-col gap-1 text-sm text-neutral-500">
              <span>Certificate ID *</span>
              {formats.length > 0 ? (
                <>
                  <select value={programType} onChange={(e) => setProgramType(e.target.value)} aria-label="Certificate ID format" className={inputClass}>
                    <option value="">Select a format…</option>
                    {formats.map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label} — next {f.nextId}
                      </option>
                    ))}
                  </select>
                  <span className="text-xs text-neutral-400">
                    {selectedFormat
                      ? `Each participant gets the next number in order, starting at ${selectedFormat.nextId}.`
                      : "Pick a saved format — each participant gets a running serial number (+1 each)."}
                  </span>
                </>
              ) : (
                <>
                  <input value={certId} onChange={(e) => setCertId(e.target.value)} placeholder="e.g. EDUFSF0101" aria-label="Certificate ID" className={cx(inputClass, "uppercase placeholder:normal-case")} />
                  <span className="text-xs text-neutral-400">No saved formats — enter a base, and each participant gets {idBase}-0001, {idBase}-0002… Add formats below to pick instead.</span>
                </>
              )}
            </label>
          </div>
          <label className="mt-3 flex flex-col gap-1 text-sm text-neutral-500">
            <span>Certificate text (optional)</span>
            <textarea
              ref={descRef}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder={"Completed the **Full Stack Foundations** program by Edutou Skill Academy."}
              aria-label="Certificate text"
              className={cx(inputClass, "leading-5")}
            />
            <span className="text-xs text-neutral-400">
              The body paragraph printed on each certificate. Wrap words in **double asterisks** for bold. Leave blank to keep the template&apos;s own text.
            </span>
          </label>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
            <span>Insert:</span>
            {[
              { tag: "{programme_date}", label: "Programme date", value: programDate },
              { tag: "{issue_date}", label: "Issued date", value: issuedOn },
              { tag: "{course}", label: "Course name", value: courseName },
            ].map((t) => (
              <button
                key={t.tag}
                type="button"
                onClick={() => insertTag(t.tag)}
                className="rounded-full border border-neutral-200 px-3 py-1 hover:border-[#ff5e00] hover:text-[#ff5e00]"
                title={`Adds ${t.tag} — filled in on each certificate`}
              >
                + {t.label}
                {t.value ? <span className="ml-1 text-neutral-400">({t.tag.includes("date") ? niceDate(t.value) : t.value})</span> : null}
              </button>
            ))}
          </div>
          <label className="mt-3 flex flex-col gap-1 text-sm text-neutral-500 sm:w-64">
            <span>Name size</span>
            <select value={nameScale} onChange={(e) => setNameScale(Number(e.target.value))} aria-label="Name size" className={inputClass}>
              <option value={1.15}>Larger</option>
              <option value={1}>Same as template (default)</option>
              <option value={0.85}>Smaller</option>
              <option value={0.7}>Small</option>
            </select>
            <span className="text-xs text-neutral-400">How big the participant name prints. Use Preview to check.</span>
          </label>
        </StepCard>

        <StepCard num={3} title="Upload participant names" hint="CSV, XLS or XLSX. Name is required; email is optional.">
          <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); readFile(e.dataTransfer.files[0]); }}>
            <input ref={fileRef} type="file" accept=".csv,.txt,.tsv,.xls,.xlsx,text/csv" className="hidden" onChange={(e) => { readFile(e.target.files?.[0]); e.target.value = ""; }} />
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" onClick={() => fileRef.current?.click()}>
                Choose CSV / Excel file
              </Button>
              {fileName && <span className="text-sm text-neutral-500">{fileName}</span>}
              {raw && (
                <Button variant="ghost" onClick={() => { setRaw(""); setFileName(""); }}>
                  Clear
                </Button>
              )}
            </div>
            <p className="mt-2 text-xs text-neutral-400">Or paste names below — one per line, or a Name / Email sheet.</p>
            <textarea value={raw} onChange={(e) => { setRaw(e.target.value); setFileName(""); }} rows={4} spellCheck={false} placeholder={"Asha Rao\nPriya S\nAravind Kumar"} aria-label="Participant names" className={cx(inputClass, "mt-1 font-mono text-xs leading-5")} />
          </div>
          {people.length > 0 && (
            <div className="mt-3 rounded-2xl bg-[#f7f7f9] p-4">
              <p className="text-sm">
                <b>{n(people.length)}</b> participant{people.length === 1 ? "" : "s"} found
              </p>
              <div className="mt-2 max-h-48 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-neutral-400">
                      <th className="py-1 pr-3 font-semibold">#</th>
                      <th className="py-1 pr-3 font-semibold">Name</th>
                      <th className="py-1 font-semibold">Email</th>
                    </tr>
                  </thead>
                  <tbody>
                    {people.slice(0, 50).map((p, i) => (
                      <tr key={i} className="border-t border-neutral-200/70">
                        <td className="py-1 pr-3 text-neutral-400">{i + 1}</td>
                        <td className="py-1 pr-3">{p.name}</td>
                        <td className="py-1 text-neutral-500">{p.email || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {people.length > 50 && <p className="mt-1 text-xs text-neutral-400">and {n(people.length - 50)} more…</p>}
              </div>
            </div>
          )}
          {raw.trim() && people.length === 0 && (
            <div className="mt-3">
              <Notice tone="error">No names found. Put one name per line, or include a Name column.</Notice>
            </div>
          )}
        </StepCard>

        <StepCard num={4} title="Enter dates">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm text-neutral-500">
              <span>Issued date *</span>
              <input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} aria-label="Issued date" className={inputClass} />
            </label>
            <label className="flex flex-col gap-1 text-sm text-neutral-500">
              <span>Programme date *</span>
              <input type="date" value={programDate} onChange={(e) => setProgramDate(e.target.value)} aria-label="Programme date" className={inputClass} />
            </label>
          </div>
        </StepCard>
      </div>

      {error && (
        <div className="mt-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      {result && (
        <div className="mt-4">
          <Notice tone={result.errorCount ? "info" : "success"}>
            Generated {n(result.generated)} certificate{result.generated === 1 ? "" : "s"}
            {result.emailed ? ` · emailed ${n(result.emailed)}` : ""}
            {result.noEmail ? ` · ${n(result.noEmail)} had no email` : ""}
            {result.duplicatesSkipped ? ` · ${n(result.duplicatesSkipped)} duplicate name${result.duplicatesSkipped === 1 ? "" : "s"} skipped` : ""}
            {result.errorCount ? ` · ${n(result.errorCount)} failed` : ""}. Saved below in All certificates.
          </Notice>
          {result.errors.length > 0 && (
            <ul className="mt-2 max-h-40 overflow-y-auto rounded-2xl bg-red-50 px-4 py-3 text-xs text-red-700">
              {result.errors.map((e, i) => (
                <li key={i} className="py-0.5">{e}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-neutral-100 pt-4">
        <label className="flex w-full items-start gap-2 text-sm text-neutral-600">
          <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} className="mt-0.5 accent-[#ff5e00]" />
          <span>
            Email each participant their certificate link right after generating
            <span className="block text-xs text-neutral-400">
              Each person gets a private link that opens only their own certificate. Only rows with an email are sent ({n(people.filter((p) => p.email).length)} of {n(people.length)}).
            </span>
          </span>
        </label>
        <Button disabled={busy || !ready} onClick={() => (sendEmail ? window.confirm(`Generate ${n(people.length)} certificates and email ${n(people.filter((p) => p.email).length)} participants?`) && generate() : generate())}>
          {busy ? "Generating…" : `${sendEmail ? "Generate & email" : "Generate certificates"}${people.length ? ` (${n(people.length)})` : ""}`}
        </Button>
        {!ready && !busy && <span className="text-xs text-neutral-400">Choose a template, pick a course and certificate ID, both dates, and add at least one name.</span>}
      </div>
    </section>
  );
}

// "2026-12-14" -> "14 December 2026", as printed on the certificate.
function niceDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${Number(m[3])} ${months[Number(m[2]) - 1]} ${m[1]}`;
}

// Lazily load the vendored SheetJS build (served from /public) only when an Excel file is chosen.
function loadXLSX(): Promise<any> {
  const w = window as unknown as { XLSX?: any; __xlsxLoading?: Promise<any> };
  if (w.XLSX) return Promise.resolve(w.XLSX);
  if (w.__xlsxLoading) return w.__xlsxLoading;
  w.__xlsxLoading = new Promise<any>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "/vendor/xlsx.mini.min.js";
    s.async = true;
    s.onload = () => (w.XLSX ? resolve(w.XLSX) : reject(new Error("xlsx")));
    s.onerror = () => reject(new Error("xlsx"));
    document.head.appendChild(s);
  });
  return w.__xlsxLoading;
}

// ---------------------------------------------------------------------------
// Certificate ID formats (the auto-ID generator)
// ---------------------------------------------------------------------------

const SEPARATORS = [
  { value: "-", label: "EDW-2026-0001" },
  { value: "", label: "EDW20260001" },
  { value: "/", label: "EDW/2026/0001" },
  { value: "_", label: "EDW_2026_0001" },
];

const BLANK_FORMAT = { key: "", label: "", prefix: "", includeYear: true, year: new Date().getFullYear(), separator: "-", seqPadding: 4, nextSeq: 1 };
type FormatDraft = typeof BLANK_FORMAT;

function preview(d: Pick<FormatDraft, "prefix" | "includeYear" | "year" | "separator" | "seqPadding" | "nextSeq">): string {
  const parts = [d.prefix.toUpperCase() || "EDW"];
  if (d.includeYear) parts.push(String(d.year));
  parts.push(String(Math.max(d.nextSeq, 1)).padStart(Math.min(Math.max(d.seqPadding, 1), 8), "0"));
  return parts.join(d.separator);
}

function IdFormats({ formats, onChange }: { formats: Format[]; onChange: () => void }) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");

  return (
    <section className={cx(SURFACE, "mt-4")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Certificate ID formats</h2>
          <p className="mt-1 text-sm text-neutral-500">Define how IDs are generated for each programme type. Leave the ID blank when adding a certificate to use the next number here.</p>
        </div>
        {!adding && (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            Add a format
          </Button>
        )}
      </div>
      {error && (
        <div className="mt-3">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      {adding && (
        <FormatEditor
          initial={BLANK_FORMAT}
          onCancel={() => setAdding(false)}
          onSave={async (d) => {
            setError("");
            try {
              await api("/api/cms/admin/certificates/id-formats", json("POST", d));
              setAdding(false);
              onChange();
            } catch (e) {
              setError(errorText(e));
            }
          }}
        />
      )}
      <div className="mt-4 space-y-2">
        {formats.length === 0 && !adding ? (
          <p className="py-6 text-center text-sm text-neutral-400">No formats yet. Add one to generate certificate IDs automatically.</p>
        ) : (
          formats.map((x) => <FormatRow key={x.id} fmt={x} onChange={onChange} onError={setError} />)
        )}
      </div>
    </section>
  );
}

function FormatRow({ fmt, onChange, onError }: { fmt: Format; onChange: () => void; onError: (m: string) => void }) {
  const [edit, setEdit] = useState(false);
  if (edit) {
    return (
      <FormatEditor
        initial={fmt}
        onCancel={() => setEdit(false)}
        onSave={async (d) => {
          onError("");
          try {
            await api(`/api/cms/admin/certificates/id-formats/${fmt.id}`, json("PUT", d));
            setEdit(false);
            onChange();
          } catch (e) {
            onError(errorText(e));
          }
        }}
      />
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#f7f7f9] px-4 py-3">
      <div className="min-w-0">
        <p className="font-medium">
          {fmt.label} <span className="ml-1 text-xs text-neutral-400">{fmt.key}</span>
        </p>
        <p className="text-sm text-neutral-500">
          Next: <span className="font-mono font-medium text-neutral-700">{fmt.nextId}</span>
        </p>
      </div>
      <div className="flex items-center gap-1">
        <Button size="sm" variant="ghost" onClick={() => setEdit(true)}>
          Edit
        </Button>
        <Button
          size="sm"
          variant="danger"
          onClick={() =>
            window.confirm(`Delete the "${fmt.label}" ID format? Certificates already issued keep their IDs.`) &&
            api(`/api/cms/admin/certificates/id-formats/${fmt.id}`, json("DELETE")).then(onChange).catch((e) => onError(errorText(e)))
          }
        >
          Delete
        </Button>
      </div>
    </div>
  );
}

function FormatEditor({ initial, onSave, onCancel }: { initial: FormatDraft | Format; onCancel: () => void; onSave: (d: FormatDraft) => Promise<void> }) {
  const [d, setD] = useState<FormatDraft>({
    key: initial.key,
    label: initial.label,
    prefix: initial.prefix,
    includeYear: initial.includeYear,
    year: initial.year,
    separator: initial.separator,
    seqPadding: initial.seqPadding,
    nextSeq: initial.nextSeq,
  });
  const [busy, setBusy] = useState(false);
  const up = (patch: Partial<FormatDraft>) => setD((x) => ({ ...x, ...patch }));
  const num = (v: string, min: number, max: number) => Math.min(Math.max(parseInt(v || "0", 10) || min, min), max);

  return (
    <div className="mt-3 rounded-2xl border border-neutral-200 p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm text-neutral-500">
          <span>Name</span>
          <input value={d.label} onChange={(e) => up({ label: e.target.value })} placeholder="Free Webinar" aria-label="Format name" className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-sm text-neutral-500">
          <span>Key (type)</span>
          <input value={d.key} onChange={(e) => up({ key: e.target.value })} placeholder="free-webinar" aria-label="Format key" className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-sm text-neutral-500">
          <span>Prefix</span>
          <input value={d.prefix} onChange={(e) => up({ prefix: e.target.value.toUpperCase() })} placeholder="EDW" aria-label="Prefix" className={cx(inputClass, "uppercase")} />
        </label>
        <label className="flex flex-col gap-1 text-sm text-neutral-500">
          <span>Year</span>
          <input type="number" value={d.year} onChange={(e) => up({ year: num(e.target.value, 2000, 2100) })} aria-label="Year" className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-sm text-neutral-500">
          <span>Digits</span>
          <input type="number" value={d.seqPadding} onChange={(e) => up({ seqPadding: num(e.target.value, 1, 8) })} aria-label="Number of digits" className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-sm text-neutral-500">
          <span>Next number</span>
          <input type="number" value={d.nextSeq} onChange={(e) => up({ nextSeq: num(e.target.value, 1, 9999999) })} aria-label="Next number" className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-sm text-neutral-500">
          <span>Separator</span>
          <select value={d.separator} onChange={(e) => up({ separator: e.target.value })} aria-label="Separator" className={inputClass}>
            {SEPARATORS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 self-end text-sm text-neutral-600">
          <input type="checkbox" checked={d.includeYear} onChange={(e) => up({ includeYear: e.target.checked })} className="h-4 w-4 accent-[#ff5e00]" />
          Include the year
        </label>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button
          disabled={busy || !d.key.trim() || !d.label.trim() || !d.prefix.trim()}
          onClick={async () => {
            setBusy(true);
            await onSave(d);
            setBusy(false);
          }}
        >
          {busy ? "Saving…" : "Save format"}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <span className="text-sm text-neutral-500">
          Next ID: <span className="font-mono font-medium text-neutral-700">{preview(d)}</span>
        </span>
      </div>
    </div>
  );
}

function CertRow({ c, templateId, onChanged, onError }: { c: Certificate; templateId: string; onChanged: () => void; onError: (m: string) => void }) {
  const [edit, setEdit] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      setEdit(null);
      onChanged();
    } catch (e) {
      onError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const put = (body: Partial<Row> | { status?: "valid" | "revoked"; published?: boolean }) => run(() => api(`/api/cms/admin/certificates/${c.id}`, json("PUT", body)));
  const generate = () => run(() => api(`/api/cms/admin/certificates/${c.id}/generate`, json("POST", { templateId: templateId || undefined })));
  const emailIt = (attach: boolean) =>
    run(() => api(`/api/cms/admin/certificates/${c.id}/email`, json("POST", { attach }))).then(() => setTimeout(onChanged, 5000));
  const openPdf = () => window.open(`${API_URL}/api/cms/admin/certificates/${c.id}/pdf`, "_blank");
  const preview = () => window.open(`${API_URL}/api/cms/admin/certificates/${c.id}/preview${templateId ? `?templateId=${templateId}` : ""}`, "_blank");

  if (edit) {
    const set = (k: keyof Row) => (e: React.ChangeEvent<HTMLInputElement>) => setEdit((x) => (x ? { ...x, [k]: e.target.value } : x));
    const cell = "rounded-lg border border-neutral-200 bg-white px-2 py-1.5 text-sm w-full";
    return (
      <tr className="border-t border-neutral-100 align-top">
        <td className="py-2 pr-3">
          <input value={edit.certificateId} onChange={set("certificateId")} aria-label="Certificate ID" className={cx(cell, "uppercase")} />
        </td>
        <td className="space-y-1 px-3 py-2">
          <input value={edit.name} onChange={set("name")} placeholder="Name" aria-label="Name" className={cell} />
          <input type="email" value={edit.email} onChange={set("email")} placeholder="Email" aria-label="Email" className={cell} />
        </td>
        <td className="space-y-1 px-3 py-2">
          <input value={edit.courseCode} onChange={set("courseCode")} placeholder="Code" aria-label="Course code" className={cx(cell, "uppercase")} />
          <input value={edit.courseName} onChange={set("courseName")} placeholder="Programme name" aria-label="Programme name" className={cell} />
        </td>
        <td className="space-y-1 px-3 py-2">
          <input type="date" value={edit.issuedOn} onChange={set("issuedOn")} aria-label="Issued on" className={cell} />
          <input type="date" value={edit.programDate} onChange={set("programDate")} aria-label="Programme date" className={cell} />
        </td>
        <td className="px-3 py-2" />
        <td className="px-3 py-2" />
        <td className="px-3 py-2" />
        <td className="whitespace-nowrap py-2 pl-3 text-right">
          <Button size="sm" disabled={busy} onClick={() => put(edit)}>
            Save
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>
            Cancel
          </Button>
        </td>
      </tr>
    );
  }

  return (
    <tr className="border-t border-neutral-100">
      <td className="py-3 pr-3 font-mono text-[13px] font-medium">{c.certificateId}</td>
      <td className="px-3 py-3">
        {c.name || <span className="text-neutral-300">—</span>}
        {c.participantEmail && <span className="block text-xs text-neutral-400">{c.participantEmail}</span>}
      </td>
      <td className="px-3 py-3">
        {c.courseCode || c.courseName ? (
          <>
            {c.courseCode && <span className="mr-1.5 rounded-md bg-[#f1f1f4] px-1.5 py-0.5 font-mono text-xs">{c.courseCode}</span>}
            <span className="text-neutral-600">{c.courseName}</span>
          </>
        ) : (
          <span className="text-neutral-300">—</span>
        )}
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-neutral-600">{day(c.issuedOn)}</td>
      <td className="whitespace-nowrap px-3 py-3 text-neutral-600" title={c.lastVerifiedAt ? `Last checked ${day(c.lastVerifiedAt)}` : "Not checked yet"}>
        {c.verifyCount ? (
          <>
            {n(c.verifyCount)}× <span className="text-xs text-neutral-400">{ago(c.lastVerifiedAt)}</span>
          </>
        ) : (
          <span className="text-neutral-300">Never</span>
        )}
      </td>
      <td className="px-3 py-3">{c.status === "valid" ? <Badge tone="green">Valid</Badge> : <Badge tone="red">Revoked</Badge>}</td>
      <td className="whitespace-nowrap px-3 py-3">
        <div className="flex flex-wrap gap-1">
          {c.hasPdf ? <Badge tone="blue">PDF</Badge> : <span className="text-xs text-neutral-300">—</span>}
          {c.published && <Badge tone="green">Live</Badge>}
        </div>
      </td>
      <td className="whitespace-nowrap px-3 py-3" title={c.participantEmail || "No email address — use Edit to add one"}>
        {!c.participantEmail ? (
          <span className="text-xs text-neutral-300">No email</span>
        ) : c.emailStatus === "sent" ? (
          <Badge tone="green">Sent ✓</Badge>
        ) : c.emailStatus === "pending" ? (
          <Badge tone="amber">Sending…</Badge>
        ) : c.emailStatus === "failed" ? (
          <Badge tone="red">Failed</Badge>
        ) : (
          <span className="text-xs text-neutral-400">Not sent</span>
        )}
      </td>
      <td className="whitespace-nowrap py-3 pl-3 text-right">
        <Button size="sm" variant="ghost" disabled={busy} onClick={preview} title="See this certificate on the selected template without saving">
          Preview
        </Button>
        {!c.hasPdf ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={generate}>
            Generate
          </Button>
        ) : (
          <>
            <Button size="sm" variant="ghost" disabled={busy} onClick={openPdf}>
              Open
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={generate} title="Regenerate with the latest template">
              Regen
            </Button>
            {!c.published ? (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => put({ published: true })}>
                Publish
              </Button>
            ) : (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => put({ published: false })}>
                Unpublish
              </Button>
            )}
            {c.participantEmail && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy || c.emailStatus === "pending"}
                title={`Email ${c.participantEmail} their private download link (publishes the certificate)`}
                onClick={() => (c.emailStatus === "sent" ? window.confirm(`Resend the certificate email to ${c.participantEmail}?`) && emailIt(false) : emailIt(false))}
              >
                {c.emailStatus === "sent" || c.emailStatus === "failed" ? "Resend" : "Email"}
              </Button>
            )}
          </>
        )}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEdit({ certificateId: c.certificateId, name: c.name, email: c.participantEmail, courseCode: c.courseCode, courseName: c.courseName, issuedOn: c.issuedOn ?? "", programDate: c.programDate ?? "" })}>
          Edit
        </Button>
        {c.status === "valid" ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => window.confirm(`Revoke ${c.certificateId}? The site will show it as revoked.`) && put({ status: "revoked" })}>
            Revoke
          </Button>
        ) : (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => put({ status: "valid" })}>
            Restore
          </Button>
        )}
        <Button
          size="sm"
          variant="danger"
          disabled={busy}
          onClick={() => window.confirm(`Delete ${c.certificateId}? It will show as "not found" on the site. Use Revoke instead to keep the record.`) && run(() => api(`/api/cms/admin/certificates/${c.id}`, json("DELETE")))}
        >
          Delete
        </Button>
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Per-course insights
// ---------------------------------------------------------------------------

function sumInsights(rows: Insight[]): Insight {
  const base: Insight = { course: "All courses", code: "", total: 0, valid: 0, revoked: 0, generated: 0, notGenerated: 0, published: 0, emailed: 0, emailsPending: 0, emailsFailed: 0, verifications: 0, checked: 0, lastIssued: null };
  for (const r of rows) {
    base.total += r.total;
    base.valid += r.valid;
    base.revoked += r.revoked;
    base.generated += r.generated;
    base.notGenerated += r.notGenerated;
    base.published += r.published;
    base.emailed += r.emailed;
    base.emailsPending += r.emailsPending;
    base.emailsFailed += r.emailsFailed;
    base.verifications += r.verifications;
    base.checked += r.checked;
    if (r.lastIssued && (!base.lastIssued || r.lastIssued > base.lastIssued)) base.lastIssued = r.lastIssued;
  }
  return base;
}

function CourseInsights({ insights }: { insights: Insight[] | null }) {
  const [sel, setSel] = useState("__all__");
  if (!insights) return null;
  const all = sumInsights(insights);
  const row = sel === "__all__" ? all : insights.find((r) => r.course === sel) ?? all;
  const pct = (part: number) => (row.total ? Math.round((part / row.total) * 100) : 0);

  const tiles = [
    { label: "Certificates", value: row.total, sub: row.code ? `Code ${row.code}` : "in this course", dot: "#ff5e00", grad: "from-[#fff0e6]" },
    { label: "Generated", value: row.generated, sub: row.notGenerated ? `${n(row.notGenerated)} not generated` : "all have a PDF", dot: "#22c55e", grad: "from-[#e9f9ef]" },
    { label: "Live (published)", value: row.published, sub: `${pct(row.published)}% of this course`, dot: "#5ec8f0", grad: "from-[#e8f8ff]" },
    { label: "Valid", value: row.valid, sub: row.revoked ? `${n(row.revoked)} revoked` : "none revoked", dot: "#8b7cf6", grad: "from-[#f1edff]" },
    { label: "Verified on site", value: row.verifications, sub: `${n(row.checked)} certificate${row.checked === 1 ? "" : "s"} checked`, dot: "#f59e0b", grad: "from-[#fff7e6]" },
    { label: "Emailed", value: row.emailed, sub: [row.emailsPending ? `${n(row.emailsPending)} sending` : "", row.emailsFailed ? `${n(row.emailsFailed)} failed` : ""].filter(Boolean).join(" · ") || "delivered", dot: "#ec4899", grad: "from-[#ffecf5]" },
  ];

  return (
    <section className={cx(SURFACE, "mt-4")}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Course insights</h2>
          <p className="mt-1 text-sm text-neutral-500">Pick a course or webinar to see its full breakdown.</p>
        </div>
        <select value={sel} onChange={(e) => setSel(e.target.value)} aria-label="Course" className={cx(inputClass, "sm:w-72")}>
          <option value="__all__">All courses — {n(all.total)} certificates</option>
          {insights.map((r) => (
            <option key={r.course} value={r.course}>
              {r.course} ({n(r.total)})
            </option>
          ))}
        </select>
      </div>

      {insights.length === 0 ? (
        <p className="py-6 text-sm text-neutral-400">No certificates yet.</p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            {tiles.map((k) => (
              <div key={k.label} className={cx("min-w-0 rounded-2xl bg-gradient-to-br to-white p-4 ring-1 ring-inset ring-neutral-100", k.grad)}>
                <p className="flex items-center gap-1.5 text-xs font-medium text-neutral-500">
                  <i className="h-2 w-2 rounded-full" style={{ background: k.dot }} />
                  {k.label}
                </p>
                <p className="mt-1.5 text-2xl font-medium tracking-tight tabular-nums">{n(k.value)}</p>
                <p className="mt-0.5 truncate text-xs text-neutral-400">{k.sub}</p>
              </div>
            ))}
          </div>
          {/* Progress of this course through the pipeline */}
          <div className="mt-4 space-y-2">
            {[
              { label: "Generated", part: row.generated, tone: "#22c55e" },
              { label: "Published", part: row.published, tone: "#5ec8f0" },
              { label: "Emailed", part: row.emailed, tone: "#ec4899" },
            ].map((b) => (
              <div key={b.label} className="flex items-center gap-3">
                <span className="w-24 shrink-0 text-xs text-neutral-500">{b.label}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-neutral-100">
                  <div className="h-full rounded-full" style={{ width: `${pct(b.part)}%`, background: b.tone }} />
                </div>
                <span className="w-16 shrink-0 text-right text-xs tabular-nums text-neutral-500">
                  {n(b.part)}/{n(row.total)}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-neutral-400">
            {row.revoked > 0 && <span className="text-red-500">{n(row.revoked)} revoked · </span>}
            Last issued {row.lastIssued ? day(row.lastIssued) : "—"}.
          </p>
        </>
      )}
    </section>
  );
}
