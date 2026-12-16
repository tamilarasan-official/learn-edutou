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
interface ImportResult { added: number; updated: number; alreadyThere: number; repeatedInFile: number; errorCount: number; errors: { row: number; certificateId: string; message: string }[] }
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

const FIELDS: (keyof Row)[] = ["certificateId", "name", "email", "courseCode", "courseName", "issuedOn", "programDate"];
const FIELD_LABEL: Record<keyof Row, string> = { certificateId: "Certificate ID", name: "Name", email: "Email", courseCode: "Course code", courseName: "Programme", issuedOn: "Issued on", programDate: "Programme date" };

// Every field except the email is required when adding certificates.
const REQUIRED_FIELDS: (keyof Row)[] = ["name", "courseCode", "courseName", "issuedOn", "programDate"];
const rowMissing = (r: Row): (keyof Row)[] => REQUIRED_FIELDS.filter((f) => !String(r[f] ?? "").trim());
const missingLabels = (r: Row): string => rowMissing(r).map((f) => FIELD_LABEL[f]).join(", ");

function headerField(h: string): keyof Row | null {
  const s = h.toLowerCase().replace(/[^a-z]/g, "");
  if (!s) return null;
  if (s.includes("cert") || s === "id" || s === "certid" || s === "certificateno") return "certificateId";
  if (s.includes("email") || s.includes("mail")) return "email";
  if (s.includes("code")) return "courseCode";
  if (s.includes("programdate") || s.includes("eventdate") || s.includes("coursedate")) return "programDate";
  if (s.includes("date") || s.includes("issued")) return "issuedOn";
  if (s.includes("course") || s.includes("programme") || s.includes("program") || s.includes("title") || s.includes("workshop")) return "courseName";
  if (s.includes("name") || s.includes("student") || s.includes("holder") || s.includes("learner") || s.includes("participant")) return "name";
  return null;
}

/**
 * Columns are found by their heading (Certificate ID, Name, Course code,
 * Course name, Issued on, in any order). Without headings the order above is
 * used, so a single column of IDs works too.
 */
function parseSheet(raw: string): { rows: Row[]; columns: (keyof Row)[] } {
  const lines = raw.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return { rows: [], columns: [] };
  const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
  const first = splitLine(lines[0], sep).map((c) => c.trim());
  const mapped = first.map(headerField);
  const hasHeader = mapped.includes("certificateId");
  const columns = hasHeader ? mapped : first.map((_, i) => FIELDS[i] ?? null);
  const rows = (hasHeader ? lines.slice(1) : lines)
    .map((l) => {
      const cells = splitLine(l, sep);
      const r: Row = { certificateId: "", name: "", email: "", courseCode: "", courseName: "", issuedOn: "", programDate: "" };
      columns.forEach((f, i) => {
        if (f && !r[f]) r[f] = (cells[i] ?? "").trim();
      });
      return r;
    })
    .filter((r) => r.certificateId || r.name || r.email);
  return { rows, columns: columns.filter((c): c is keyof Row => !!c) };
}

const TEMPLATE =
  "Certificate ID,Name,Email,Course code,Course name,Issued on,Programme date\n" +
  "EDUFSF0101252,Priya S,priya@example.com,FSF0101,Full Stack Foundations,12-03-2025,10-03-2025\n";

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

      <EntryPanel onDone={reload} formats={formats} />

      <Templates templates={templates} onChange={loadTemplates} />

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
      <p className="mt-6 text-center text-xs text-neutral-300">Certificates build: auto-map + required-fields · 2026-12-16</p>
    </>
  );
}

// ---------------------------------------------------------------------------

/**
 * Add participants one of two ways, switched with a segmented control:
 * "Add one" (a single certificate) or "Bulk upload" (many at once — paste / CSV
 * / Excel, or a typed table). Both create certificates through the same path,
 * so a bulk-made certificate behaves exactly like one added on its own.
 */
function EntryPanel({ onDone, formats }: { onDone: () => void; formats: Format[] }) {
  const [mode, setMode] = useState<"bulk" | "one">("bulk");
  return (
    <div className="mt-4">
      <div className="mb-3 flex items-center gap-3">
        <Segmented
          label="Add participants"
          value={mode}
          onChange={(v) => setMode(v as "bulk" | "one")}
          options={[
            { value: "bulk", label: "Bulk upload" },
            { value: "one", label: "Add one" },
          ]}
        />
        <span className="hidden text-sm text-neutral-400 sm:inline">
          {mode === "bulk" ? "Add many at once — paste, CSV/Excel, or type a table." : "Add a single certificate."}
        </span>
      </div>
      {mode === "one" ? (
        <div className="max-w-xl">
          <AddOne onDone={onDone} formats={formats} />
        </div>
      ) : (
        <Upload onDone={onDone} formats={formats} />
      )}
    </div>
  );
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


function Upload({ onDone, formats }: { onDone: () => void; formats: Format[] }) {
  const [mode, setMode] = useState<"paste" | "type">("paste");
  const [raw, setRaw] = useState("");
  const [fileName, setFileName] = useState("");
  const [existing, setExisting] = useState<"skip" | "update">("skip");
  const [autoType, setAutoType] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [tableRows, setTableRows] = useState<Row[]>(() => [{ ...EMPTY }, { ...EMPTY }, { ...EMPTY }]);

  const parsed = useMemo(() => parseSheet(raw), [raw]);
  const typedRows = tableRows.filter((r) => r.name.trim() || r.email.trim() || r.certificateId.trim());
  const incompleteTyped = typedRows.filter((r) => rowMissing(r).length > 0);
  // Rows parsed from a pasted sheet / CSV / Excel that are missing a required field.
  const invalidParsed = parsed.rows.map((r, i) => ({ i, miss: rowMissing(r) })).filter((x) => x.miss.length > 0);

  const readFile = (f: File | undefined) => {
    if (!f) return;
    setResult(null);
    setError("");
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
        .catch(() => setError("Couldn't read that Excel file. Save it as CSV (File → Save As → CSV), or copy the cells and paste them below."));
      return;
    }
    f.text().then((t) => {
      setRaw(t);
      setFileName(f.name);
    });
  };

  const submit = async (rows: object[], onSuccess: () => void) => {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const r = await api<{ data: ImportResult }>("/api/cms/admin/certificates/import", json("POST", { rows, existing, programType: autoType }));
      setResult(r.data);
      if (r.data.errorCount === 0) onSuccess();
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const upload = () =>
    submit(parsed.rows, () => {
      setRaw("");
      setFileName("");
    });
  const saveTable = () => submit(typedRows, () => setTableRows([{ ...EMPTY }, { ...EMPTY }, { ...EMPTY }]));
  const setCell = (i: number, k: keyof Row, v: string) => setTableRows((xs) => xs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));

  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`;

  return (
    <section className={SURFACE}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-tight">Bulk upload — add many students</h2>
        <a href={template} download="certificates-template.csv" className="text-sm font-medium text-[#c74a00] hover:underline">
          Download template
        </a>
      </div>
      <p className="mt-1 text-sm text-neutral-500">
        Add students two ways: <b>Paste / CSV</b> if you already have a sheet (CSV or <b>Excel .xlsx</b>, or paste rows), or <b>Type rows</b> to enter them by hand. <b>All fields are required except email</b> — Name, Course code, Course / programme name, Issued on and Programme date. Certificate ID is optional (leave blank to auto-generate; pick a programme type). Saving creates the certificates; each row then has a <b>Preview</b> button and an Edit.
      </p>

      <div className="mt-3">
        <Segmented
          label="How to add"
          value={mode}
          onChange={setMode}
          options={[
            { value: "paste", label: "Paste / CSV" },
            { value: "type", label: "Type rows" },
          ]}
        />
      </div>

      {mode === "type" && (
        <div className="mt-4 space-y-3">
          {tableRows.map((r, i) => (
            <div key={i} className="rounded-2xl border border-neutral-200 p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-neutral-500">Student {i + 1}</span>
                {tableRows.length > 1 && (
                  <button type="button" onClick={() => setTableRows((xs) => xs.filter((_, j) => j !== i))} aria-label={`Remove student ${i + 1}`} className="rounded-full px-2 py-1 text-xs font-medium text-neutral-400 hover:bg-neutral-100 hover:text-red-600">
                    Remove
                  </button>
                )}
              </div>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input value={r.name} onChange={(e) => setCell(i, "name", e.target.value)} placeholder="Name on the certificate *" aria-label={`Name, student ${i + 1}`} className={inputClass} />
                <input type="email" value={r.email} onChange={(e) => setCell(i, "email", e.target.value)} placeholder="Participant email (optional, for sending)" aria-label={`Participant email, student ${i + 1}`} className={inputClass} />
                <input value={r.courseCode} onChange={(e) => setCell(i, "courseCode", e.target.value)} placeholder="Course code, e.g. FSF0101 *" aria-label={`Course code, student ${i + 1}`} className={cx(inputClass, "uppercase placeholder:normal-case")} />
                <input value={r.courseName} onChange={(e) => setCell(i, "courseName", e.target.value)} placeholder="Programme name *" aria-label={`Programme name, student ${i + 1}`} className={inputClass} />
                <label className="flex items-center gap-3 text-sm text-neutral-500">
                  <span className="shrink-0 w-24">Issued on *</span>
                  <input type="date" value={r.issuedOn} onChange={(e) => setCell(i, "issuedOn", e.target.value)} aria-label={`Issued on, student ${i + 1}`} className={inputClass} />
                </label>
                <label className="flex items-center gap-3 text-sm text-neutral-500">
                  <span className="shrink-0 w-24">Programme date *</span>
                  <input type="date" value={r.programDate} onChange={(e) => setCell(i, "programDate", e.target.value)} aria-label={`Programme date, student ${i + 1}`} className={inputClass} />
                </label>
                <input value={r.certificateId} onChange={(e) => setCell(i, "certificateId", e.target.value)} placeholder="Certificate ID (optional — auto-generated)" aria-label={`Certificate ID, student ${i + 1}`} className={cx(inputClass, "uppercase placeholder:normal-case sm:col-span-2")} />
                {rowMissing(r).length > 0 && (r.name.trim() || r.email.trim() || r.certificateId.trim()) && (
                  <p className="text-xs text-amber-600 sm:col-span-2">Missing: {missingLabels(r)}.</p>
                )}
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="ghost" onClick={() => setTableRows((xs) => [...xs, { ...EMPTY }])}>
              + Add student
            </Button>
            {formats.length > 0 && (
              <label className="flex items-center gap-2 text-sm text-neutral-600">
                <span className="shrink-0">Auto-ID type</span>
                <select value={autoType} onChange={(e) => setAutoType(e.target.value)} aria-label="Generate IDs for type" className={cx(inputClass, "py-1.5 sm:w-56")}>
                  <option value="">None (type the ID)</option>
                  {formats.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label} — next {f.nextId}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Button className="sm:ml-auto" disabled={busy || typedRows.length === 0 || incompleteTyped.length > 0} onClick={saveTable}>
              {busy ? "Saving…" : `Save ${n(typedRows.length)} student${typedRows.length === 1 ? "" : "s"}`}
            </Button>
          </div>
          <p className="text-xs text-neutral-400">
            All fields except email are required (marked <b>*</b>). Leave Certificate ID blank and pick an Auto-ID type to generate IDs. Empty students are ignored.
            {incompleteTyped.length > 0 && <span className="text-amber-600"> {n(incompleteTyped.length)} student{incompleteTyped.length === 1 ? "" : "s"} still missing required fields.</span>}
          </p>
        </div>
      )}

      {mode === "paste" && (
      <>
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          readFile(e.dataTransfer.files[0]);
        }}
        className="mt-4"
      >
        <textarea
          value={raw}
          onChange={(e) => {
            setRaw(e.target.value);
            setFileName("");
            setResult(null);
          }}
          rows={6}
          spellCheck={false}
          placeholder={"Certificate ID\tName\tEmail\tCourse code\tCourse name\tIssued on\tProgramme date\nEDUFSF0101252\tPriya S\tpriya@example.com\tFSF0101\tFull Stack Foundations\t12-03-2025\t10-03-2025"}
          aria-label="Certificate rows"
          className={cx(inputClass, "font-mono text-xs leading-5")}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input ref={fileRef} type="file" accept=".csv,.txt,.tsv,.xls,.xlsx,text/csv" className="hidden" onChange={(e) => (readFile(e.target.files?.[0]), (e.target.value = ""))} />
        <Button variant="secondary" onClick={() => fileRef.current?.click()}>
          Choose CSV / Excel file
        </Button>
        {fileName && <span className="text-sm text-neutral-500">{fileName}</span>}
        {raw && (
          <Button variant="ghost" onClick={() => (setRaw(""), setFileName(""), setResult(null))}>
            Clear
          </Button>
        )}
      </div>

      {parsed.rows.length > 0 && (
        <div className="mt-4 rounded-2xl bg-[#f7f7f9] p-4">
          <p className="text-sm">
            <b>{n(parsed.rows.length)}</b> certificate{parsed.rows.length === 1 ? "" : "s"} found · reading {parsed.columns.map((c) => FIELD_LABEL[c]).join(", ")}
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[520px] text-xs">
              <thead>
                <tr className="text-left text-neutral-400">
                  {parsed.columns.map((c) => (
                    <th key={c} className="py-1 pr-3 font-semibold">
                      {FIELD_LABEL[c]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {parsed.rows.slice(0, 4).map((r, i) => (
                  <tr key={i} className="border-t border-neutral-200/70">
                    {parsed.columns.map((c) => (
                      <td key={c} className="py-1.5 pr-3">
                        {r[c] || "—"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {parsed.rows.length > 4 && <p className="mt-1 text-xs text-neutral-400">and {n(parsed.rows.length - 4)} more</p>}
          </div>
          {!parsed.columns.includes("certificateId") && formats.length > 0 && (
            <label className="mt-3 flex flex-col gap-1 text-sm text-neutral-600">
              <span>No ID column — generate IDs for programme type:</span>
              <select value={autoType} onChange={(e) => setAutoType(e.target.value)} aria-label="Generate IDs for type" className={cx(inputClass, "sm:w-72")}>
                <option value="">Choose a programme type…</option>
                {formats.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label} — next {f.nextId}
                  </option>
                ))}
              </select>
            </label>
          )}
          {invalidParsed.length > 0 && (
            <div className="mt-3">
              <Notice tone="error">
                {n(invalidParsed.length)} of {n(parsed.rows.length)} row{parsed.rows.length === 1 ? "" : "s"} are missing required fields (all fields except email are required). Fix them in your sheet and re-upload.
                {invalidParsed.slice(0, 3).map((x) => (
                  <span key={x.i} className="mt-1 block text-xs">
                    Row {x.i + 1}: missing {x.miss.map((f) => FIELD_LABEL[f]).join(", ")}
                  </span>
                ))}
                {invalidParsed.length > 3 && <span className="mt-1 block text-xs">and {n(invalidParsed.length - 3)} more…</span>}
              </Notice>
            </div>
          )}
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Segmented
              label="IDs already added"
              value={existing}
              onChange={setExisting}
              options={[
                { value: "skip", label: "Skip IDs already added" },
                { value: "update", label: "Update them" },
              ]}
            />
            <Button onClick={upload} disabled={busy || invalidParsed.length > 0 || (!parsed.columns.includes("certificateId") && !autoType)}>
              {busy ? "Uploading…" : `Upload ${n(parsed.rows.length)}`}
            </Button>
          </div>
        </div>
      )}
      {raw.trim() && parsed.rows.length === 0 && (
        <div className="mt-4">
          <Notice tone="error">No rows found. Include at least a Certificate ID, Name or Email column.</Notice>
        </div>
      )}
      </>
      )}

      {error && (
        <div className="mt-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      {result && (
        <div className="mt-4 space-y-2">
          <Notice tone={result.errorCount ? "info" : "success"}>
            {n(result.added)} added
            {result.updated ? ` · ${n(result.updated)} updated` : ""}
            {result.alreadyThere ? ` · ${n(result.alreadyThere)} were already added (skipped)` : ""}
            {result.repeatedInFile ? ` · ${n(result.repeatedInFile)} repeated in the list` : ""}
            {result.errorCount ? ` · ${n(result.errorCount)} rows need fixing` : ""}
          </Notice>
          {result.errors.length > 0 && (
            <ul className="max-h-48 overflow-y-auto rounded-2xl bg-red-50 px-4 py-3 text-xs text-red-700">
              {result.errors.map((e) => (
                <li key={e.row} className="py-0.5">
                  Row {e.row}
                  {e.certificateId ? ` (${e.certificateId})` : ""}: {e.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

const EMPTY: Row = { certificateId: "", name: "", email: "", courseCode: "", courseName: "", issuedOn: "", programDate: "" };

function AddOne({ onDone, formats }: { onDone: () => void; formats: Format[] }) {
  const [f, setF] = useState<Row>(EMPTY);
  const [auto, setAuto] = useState(false);
  const [programType, setProgramType] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const set = (k: keyof Row) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  // Default to auto-generate once formats exist and pick the first type.
  useEffect(() => {
    if (formats.length && !programType) {
      setProgramType(formats[0].key);
      setAuto(true);
    }
  }, [formats, programType]);

  const chosen = formats.find((x) => x.key === programType);
  const missing = rowMissing(f);
  const ready = (auto ? !!programType : !!f.certificateId.trim()) && missing.length === 0;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const body = auto ? { ...f, certificateId: "", programType } : { ...f, programType: "" };
      const r = await api<{ data: Certificate }>("/api/cms/admin/certificates", json("POST", body));
      setMsg({ tone: "success", text: `${r.data.certificateId} added.` });
      setF(EMPTY);
      onDone();
    } catch (err) {
      setMsg({ tone: "error", text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className={SURFACE}>
      <h2 className="text-lg font-semibold tracking-tight">Add one</h2>
      {formats.length > 0 && (
        <div className="mt-3">
          <Segmented
            label="Certificate ID"
            value={auto ? "auto" : "manual"}
            onChange={(v) => setAuto(v === "auto")}
            options={[
              { value: "auto", label: "Generate ID" },
              { value: "manual", label: "Type an ID" },
            ]}
          />
        </div>
      )}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-1">
        {auto && formats.length > 0 ? (
          <label className="flex flex-col gap-1 text-sm text-neutral-500">
            <span>Programme type → ID</span>
            <select value={programType} onChange={(e) => setProgramType(e.target.value)} aria-label="Programme type" className={inputClass}>
              {formats.map((x) => (
                <option key={x.key} value={x.key}>
                  {x.label} — next {x.nextId}
                </option>
              ))}
            </select>
            {chosen && <span className="text-xs text-neutral-400">This certificate will be {chosen.nextId}.</span>}
          </label>
        ) : (
          <input required={!auto} value={f.certificateId} onChange={set("certificateId")} placeholder="Certificate ID, e.g. EDUFSF0101252" aria-label="Certificate ID" className={cx(inputClass, "uppercase placeholder:normal-case")} />
        )}
        <input required value={f.name} onChange={set("name")} placeholder="Name on the certificate *" aria-label="Name" className={inputClass} />
        <input type="email" value={f.email} onChange={set("email")} placeholder="Participant email (optional, for sending)" aria-label="Participant email" className={inputClass} />
        <input required value={f.courseCode} onChange={set("courseCode")} placeholder="Course code, e.g. FSF0101 *" aria-label="Course code" className={cx(inputClass, "uppercase placeholder:normal-case")} />
        <input required value={f.courseName} onChange={set("courseName")} placeholder="Programme name *" aria-label="Programme name" className={inputClass} />
        <label className="flex items-center gap-3 text-sm text-neutral-500">
          <span className="shrink-0 w-24">Issued on *</span>
          <input required type="date" value={f.issuedOn} onChange={set("issuedOn")} aria-label="Issued on" className={inputClass} />
        </label>
        <label className="flex items-center gap-3 text-sm text-neutral-500">
          <span className="shrink-0 w-24">Programme date *</span>
          <input required type="date" value={f.programDate} onChange={set("programDate")} aria-label="Programme date" className={inputClass} />
        </label>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || !ready}>
          {busy ? "Adding…" : "Add certificate"}
        </Button>
        {missing.length > 0 && <span className="text-xs text-neutral-400">Required: {missing.map((f) => FIELD_LABEL[f]).join(", ")}. Email is optional.</span>}
      </div>
      {msg && (
        <div className="mt-3">
          <Notice tone={msg.tone}>{msg.text}</Notice>
        </div>
      )}
    </form>
  );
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
  const emailIt = (attach: boolean) => run(() => api(`/api/cms/admin/certificates/${c.id}/email`, json("POST", { attach })));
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
          {c.emailStatus === "sent" && <Badge tone="brand">Emailed</Badge>}
          {c.emailStatus === "pending" && <Badge tone="amber">Sending</Badge>}
          {c.emailStatus === "failed" && <Badge tone="red">Email failed</Badge>}
        </div>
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
            {c.participantEmail && c.published && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => emailIt(window.confirm("Attach the PDF to the email? OK = attach, Cancel = link only."))}>
                Email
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
