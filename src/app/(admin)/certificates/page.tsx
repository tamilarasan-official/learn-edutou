"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorText, json, SITE_URL } from "@/lib/api";
import { PageHeader } from "@/components/AdminShell";
import { Badge, Button, cx, inputClass, Notice, Segmented, Spinner } from "@/components/ui";

interface Certificate {
  id: string;
  certificateId: string;
  name: string;
  courseCode: string;
  courseName: string;
  issuedOn: string | null;
  status: "valid" | "revoked";
  verifyCount: number;
  lastVerifiedAt: string | null;
  createdAt: string;
}
interface Stats { total: number; valid: number; revoked: number; checks: number; checked: number; checks7d: number }
interface ListResponse { data: Certificate[]; total: number; stats: Stats; courses: { code: string; name: string; n: number }[] }
interface ImportResult { added: number; updated: number; alreadyThere: number; repeatedInFile: number; errorCount: number; errors: { row: number; certificateId: string; message: string }[] }

type Row = { certificateId: string; name: string; courseCode: string; courseName: string; issuedOn: string };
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

const FIELDS: (keyof Row)[] = ["certificateId", "name", "courseCode", "courseName", "issuedOn"];
const FIELD_LABEL: Record<keyof Row, string> = { certificateId: "Certificate ID", name: "Name", courseCode: "Course code", courseName: "Course name", issuedOn: "Issued on" };

function headerField(h: string): keyof Row | null {
  const s = h.toLowerCase().replace(/[^a-z]/g, "");
  if (!s) return null;
  if (s.includes("cert") || s === "id" || s === "certid" || s === "certificateno") return "certificateId";
  if (s.includes("code")) return "courseCode";
  if (s.includes("date") || s.includes("issued")) return "issuedOn";
  if (s.includes("course") || s.includes("programme") || s.includes("program") || s.includes("title")) return "courseName";
  if (s.includes("name") || s.includes("student") || s.includes("holder") || s.includes("learner")) return "name";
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
      const r: Row = { certificateId: "", name: "", courseCode: "", courseName: "", issuedOn: "" };
      columns.forEach((f, i) => {
        if (f && !r[f]) r[f] = (cells[i] ?? "").trim();
      });
      return r;
    })
    .filter((r) => r.certificateId);
  return { rows, columns: columns.filter((c): c is keyof Row => !!c) };
}

const TEMPLATE = "Certificate ID,Name,Course code,Course name,Issued on\nEDUFSF0101252,Priya S,FSF0101,Full Stack Foundations,12-03-2025\n";

// ---------------------------------------------------------------------------

export default function CertificatesPage() {
  const [list, setList] = useState<ListResponse | null>(null);
  const [extra, setExtra] = useState<Certificate[]>([]);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [course, setCourse] = useState("");
  const [error, setError] = useState("");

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
  const s = list?.stats;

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
          { label: "Certificates", value: s ? n(s.total) : "—", sub: list ? `${n(list.courses.length)} course code${list.courses.length === 1 ? "" : "s"}` : "", grad: "from-[#fff0e6]", dot: "#ff5e00" },
          { label: "Valid", value: s ? n(s.valid) : "—", sub: "Show as verified", grad: "from-[#e9f9ef]", dot: "#22c55e" },
          { label: "Revoked", value: s ? n(s.revoked) : "—", sub: "Show as revoked", grad: "from-[#ffecec]", dot: "#ef4444" },
          { label: "Checked on the site", value: s ? n(s.checks) : "—", sub: s ? `${n(s.checked)} certificates · ${n(s.checks7d)} this week` : "", grad: "from-[#f1edff]", dot: "#8b7cf6" },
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

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <Upload onDone={load} />
        <AddOne onDone={load} />
      </div>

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
                    <th className="py-2 pl-3" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <CertRow key={c.id} c={c} onChanged={load} onError={setError} />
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
    </>
  );
}

// ---------------------------------------------------------------------------

function Upload({ onDone }: { onDone: () => void }) {
  const [raw, setRaw] = useState("");
  const [fileName, setFileName] = useState("");
  const [existing, setExisting] = useState<"skip" | "update">("skip");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => parseSheet(raw), [raw]);

  const readFile = (f: File | undefined) => {
    if (!f) return;
    if (/\.xlsx?$/i.test(f.name)) {
      setError("Excel files can't be read directly. In Excel use File → Save As → CSV, or copy the cells and paste them below.");
      return;
    }
    f.text().then((t) => {
      setRaw(t);
      setFileName(f.name);
      setResult(null);
      setError("");
    });
  };

  const upload = async () => {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const r = await api<{ data: ImportResult }>("/api/cms/admin/certificates/import", json("POST", { rows: parsed.rows, existing }));
      setResult(r.data);
      if (r.data.errorCount === 0) {
        setRaw("");
        setFileName("");
      }
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`;

  return (
    <section className={SURFACE}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-tight">Upload certificate IDs</h2>
        <a href={template} download="certificates-template.csv" className="text-sm font-medium text-[#c74a00] hover:underline">
          Download template
        </a>
      </div>
      <p className="mt-1 text-sm text-neutral-500">
        Choose a CSV file, or copy the rows from Excel / Google Sheets and paste them here. Columns: <b>Certificate ID</b> (needed), Name, Course code, Course name, Issued on.
      </p>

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
          placeholder={"Certificate ID\tName\tCourse code\tCourse name\tIssued on\nEDUFSF0101252\tPriya S\tFSF0101\tFull Stack Foundations\t12-03-2025"}
          aria-label="Certificate rows"
          className={cx(inputClass, "font-mono text-xs leading-5")}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input ref={fileRef} type="file" accept=".csv,.txt,.tsv,.xls,.xlsx,text/csv" className="hidden" onChange={(e) => (readFile(e.target.files?.[0]), (e.target.value = ""))} />
        <Button variant="secondary" onClick={() => fileRef.current?.click()}>
          Choose CSV file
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
            <Button onClick={upload} disabled={busy}>
              {busy ? "Uploading…" : `Upload ${n(parsed.rows.length)}`}
            </Button>
          </div>
        </div>
      )}
      {raw.trim() && parsed.rows.length === 0 && (
        <div className="mt-4">
          <Notice tone="error">No certificate IDs found. Put the IDs in the first column, or add a heading row with &quot;Certificate ID&quot;.</Notice>
        </div>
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

const EMPTY: Row = { certificateId: "", name: "", courseCode: "", courseName: "", issuedOn: "" };

function AddOne({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState<Row>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const set = (k: keyof Row) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ data: Certificate }>("/api/cms/admin/certificates", json("POST", f));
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
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-1">
        <input required value={f.certificateId} onChange={set("certificateId")} placeholder="Certificate ID, e.g. EDUFSF0101252" aria-label="Certificate ID" className={cx(inputClass, "uppercase placeholder:normal-case")} />
        <input value={f.name} onChange={set("name")} placeholder="Name on the certificate" aria-label="Name" className={inputClass} />
        <input value={f.courseCode} onChange={set("courseCode")} placeholder="Course code, e.g. FSF0101" aria-label="Course code" className={cx(inputClass, "uppercase placeholder:normal-case")} />
        <input value={f.courseName} onChange={set("courseName")} placeholder="Course name" aria-label="Course name" className={inputClass} />
        <label className="flex items-center gap-3 text-sm text-neutral-500">
          <span className="shrink-0">Issued on</span>
          <input type="date" value={f.issuedOn} onChange={set("issuedOn")} aria-label="Issued on" className={inputClass} />
        </label>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <Button type="submit" disabled={busy || !f.certificateId.trim()}>
          {busy ? "Adding…" : "Add certificate"}
        </Button>
      </div>
      {msg && (
        <div className="mt-3">
          <Notice tone={msg.tone}>{msg.text}</Notice>
        </div>
      )}
    </form>
  );
}

function CertRow({ c, onChanged, onError }: { c: Certificate; onChanged: () => void; onError: (m: string) => void }) {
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
  const put = (body: Partial<Row> | { status: "valid" | "revoked" }) => run(() => api(`/api/cms/admin/certificates/${c.id}`, json("PUT", body)));

  if (edit) {
    const set = (k: keyof Row) => (e: React.ChangeEvent<HTMLInputElement>) => setEdit((x) => (x ? { ...x, [k]: e.target.value } : x));
    const cell = "rounded-lg border border-neutral-200 bg-white px-2 py-1.5 text-sm w-full";
    return (
      <tr className="border-t border-neutral-100 align-top">
        <td className="py-2 pr-3">
          <input value={edit.certificateId} onChange={set("certificateId")} aria-label="Certificate ID" className={cx(cell, "uppercase")} />
        </td>
        <td className="px-3 py-2">
          <input value={edit.name} onChange={set("name")} aria-label="Name" className={cell} />
        </td>
        <td className="space-y-1 px-3 py-2">
          <input value={edit.courseCode} onChange={set("courseCode")} placeholder="Code" aria-label="Course code" className={cx(cell, "uppercase")} />
          <input value={edit.courseName} onChange={set("courseName")} placeholder="Course name" aria-label="Course name" className={cell} />
        </td>
        <td className="px-3 py-2">
          <input type="date" value={edit.issuedOn} onChange={set("issuedOn")} aria-label="Issued on" className={cell} />
        </td>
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
      <td className="px-3 py-3">{c.name || <span className="text-neutral-300">—</span>}</td>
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
      <td className="whitespace-nowrap py-3 pl-3 text-right">
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEdit({ certificateId: c.certificateId, name: c.name, courseCode: c.courseCode, courseName: c.courseName, issuedOn: c.issuedOn ?? "" })}>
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
