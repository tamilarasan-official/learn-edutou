"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api, API_URL, errorText, json } from "@/lib/api";
import { Button, cx, inputClass, Notice } from "@/components/ui";

const SURFACE = "min-w-0 rounded-3xl bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-6";

export type Field = "name" | "program" | "course_code" | "program_date" | "certificate_id" | "issue_date";
export interface Placeholder {
  field: Field;
  xPct: number;
  yPct: number;
  sizePct: number;
  align: "left" | "center" | "right";
  color: string;
  bold: boolean;
  font?: "helvetica" | "montserrat";
  fit?: boolean;
  cover?: boolean;
  coverColor?: string;
  coverPad?: number;
  coverH?: number;
  coverW?: number;
}
export interface Template {
  id: string;
  name: string;
  programType: string;
  fileType: "image" | "pdf";
  width: number;
  height: number;
  placeholders: Placeholder[];
}

const FIELD_LABEL: Record<Field, string> = {
  name: "Name",
  program: "Programme",
  course_code: "Course code",
  program_date: "Programme date",
  certificate_id: "Certificate ID",
  issue_date: "Issue date",
};
const SAMPLE: Record<Field, string> = {
  name: "Asha Rao",
  program: "First Principles Workshop",
  course_code: "FSF0101",
  program_date: "10 December 2026",
  certificate_id: "EDW-2026-0001",
  issue_date: "12 December 2026",
};
const ALL_FIELDS: Field[] = ["name", "program", "course_code", "program_date", "certificate_id", "issue_date"];
const newPlaceholder = (field: Field): Placeholder => ({ field, xPct: 0.5, yPct: 0.5, sizePct: 0.05, align: "center", color: "#111111", bold: field === "name", font: "helvetica", fit: true, cover: false, coverColor: "#000000", coverPad: 0, coverH: 0 });

// Font size shown as a friendly 1–10 scale that maps to a fraction of the certificate height.
const SIZE_MIN = 0.02;
const SIZE_STEP = (0.14 - 0.02) / 9;
const pctToLevel = (pct: number) => Math.min(10, Math.max(1, Math.round((pct - SIZE_MIN) / SIZE_STEP) + 1));
const levelToPct = (level: number) => Math.round((SIZE_MIN + (level - 1) * SIZE_STEP) * 1000) / 1000;

export function Templates({ templates, onChange }: { templates: Template[]; onChange: () => void }) {
  const [editing, setEditing] = useState<Template | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  return (
    <section className={cx(SURFACE, "mt-4")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Certificate templates</h2>
          <p className="mt-1 text-sm text-neutral-500">
            Upload your certificate design as a <b>PDF</b> (the Canva/Word export, with its labels like <i>NAME</i> and <i>Certificate&nbsp;ID:</i>). Fields are <b>mapped automatically</b> — the name, certificate ID and course code are detected, matched to the design&apos;s own font and colour, and reused for every student. No manual placing. Open <b>Adjust placement</b> only to tweak or to map an image (PNG/JPG) template by hand.
          </p>
        </div>
        <UploadTemplate onDone={onChange} onError={setError} onNote={setNote} />
      </div>
      {note && (
        <div className="mt-3">
          <Notice tone="success">{note}</Notice>
        </div>
      )}
      {error && (
        <div className="mt-3">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {templates.length === 0 ? (
          <p className="py-6 text-sm text-neutral-400">No templates yet. Upload one, or leave it empty to use a plain generated certificate.</p>
        ) : (
          templates.map((t) => (
            <div key={t.id} className="rounded-2xl border border-neutral-200 p-3">
              <div className="aspect-[1.6/1] overflow-hidden rounded-xl bg-neutral-100">
                <TemplateThumb id={t.id} fileType={t.fileType} />
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{t.name}</p>
                  <p className="text-xs text-neutral-400">
                    {t.placeholders.length === 0 ? "No fields yet" : `${t.placeholders.length} field${t.placeholders.length === 1 ? "" : "s"} mapped`}
                    {t.programType ? ` · ${t.programType}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setEditing(t)}>
                    Adjust placement
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => window.confirm(`Delete template "${t.name}"? Certificates already generated keep their files.`) && api(`/api/cms/admin/certificate-templates/${t.id}`, json("DELETE")).then(onChange).catch((e) => setError(errorText(e)))}>
                    Delete
                  </Button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
      {editing && (
        <TemplateEditor
          template={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChange();
          }}
        />
      )}
    </section>
  );
}

function useTemplateImage(id: string): string {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let revoke = "";
    fetch(`${API_URL}/api/cms/admin/certificate-templates/${id}/file`, { credentials: "include" })
      .then((r) => (r.ok ? r.blob() : Promise.reject()))
      .then((b) => {
        revoke = URL.createObjectURL(b);
        setUrl(revoke);
      })
      .catch(() => {});
    return () => {
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [id]);
  return url;
}

function TemplateThumb({ id, fileType }: { id: string; fileType: "image" | "pdf" }) {
  const url = useTemplateImage(id);
  if (fileType === "pdf") return <div className="grid h-full place-items-center text-xs text-neutral-400">PDF template</div>;
  if (!url) return <div className="h-full animate-pulse bg-neutral-200" />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="" className="h-full w-full object-contain" />;
}

function UploadTemplate({ onDone, onError, onNote }: { onDone: () => void; onError: (m: string) => void; onNote: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    onError("");
    onNote("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("name", file.name.replace(/\.[^.]+$/, "").slice(0, 100) || "Template");
      const res = (await api("/api/cms/admin/certificate-templates", { method: "POST", body: fd })) as {
        data?: { autoMapped?: boolean; detectedFields?: Field[] };
      };
      const d = res?.data;
      if (d?.autoMapped && d.detectedFields?.length) {
        onNote(`Template uploaded. Auto-mapped ${d.detectedFields.length} field${d.detectedFields.length === 1 ? "" : "s"}: ${d.detectedFields.map((f) => FIELD_LABEL[f]).join(", ")}. Preview it to check, or open Adjust placement to tweak.`);
      } else {
        onNote("Template uploaded. No labels were detected automatically — open Adjust placement to position the fields by hand.");
      }
      onDone();
    } catch (e) {
      onError(errorText(e));
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = "";
    }
  };
  return (
    <>
      <input ref={ref} type="file" accept="image/png,image/jpeg,application/pdf" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
      <Button variant="secondary" disabled={busy} onClick={() => ref.current?.click()}>
        {busy ? "Uploading…" : "Upload template"}
      </Button>
    </>
  );
}

function TemplateEditor({ template, onClose, onSaved }: { template: Template; onClose: () => void; onSaved: () => void }) {
  const url = useTemplateImage(template.id);
  const [items, setItems] = useState<Placeholder[]>(template.placeholders);
  const [sel, setSel] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);

  const used = useMemo(() => new Set(items.map((i) => i.field)), [items]);
  const current = items[sel];
  const patch = (p: Partial<Placeholder>) => setItems((xs) => xs.map((x, i) => (i === sel ? { ...x, ...p } : x)));

  const addField = (field: Field) => {
    setItems((xs) => [...xs, newPlaceholder(field)]);
    setSel(items.length);
  };
  const removeCurrent = () => {
    setItems((xs) => xs.filter((_, i) => i !== sel));
    setSel(0);
  };

  const pointToPct = (clientX: number, clientY: number) => {
    const box = boxRef.current!.getBoundingClientRect();
    return { xPct: Math.min(Math.max((clientX - box.left) / box.width, 0), 1), yPct: Math.min(Math.max((clientY - box.top) / box.height, 0), 1) };
  };

  // Load Montserrat so the editor preview matches templates that use it.
  useEffect(() => {
    if (document.getElementById("montserrat-font")) return;
    const link = document.createElement("link");
    link.id = "montserrat-font";
    link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?family=Montserrat:wght@400;700&display=swap";
    document.head.appendChild(link);
  }, []);

  useEffect(() => {
    const move = (e: MouseEvent) => {
      if (drag.current === null) return;
      const { xPct, yPct } = pointToPct(e.clientX, e.clientY);
      setItems((xs) => xs.map((x, i) => (i === drag.current ? { ...x, xPct, yPct } : x)));
    };
    const up = () => (drag.current = null);
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
  }, []);

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/api/cms/admin/certificate-templates/${template.id}`, json("PUT", { placeholders: items }));
      onSaved();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  const [mapping, setMapping] = useState(false);
  const autoMap = async () => {
    setMapping(true);
    setError("");
    try {
      const res = (await api(`/api/cms/admin/certificate-templates/${template.id}/auto-map`, json("POST"))) as {
        data?: { placeholders?: Placeholder[]; detectedFields?: Field[] };
      };
      const ph = res?.data?.placeholders;
      if (ph && ph.length) {
        setItems(ph);
        setSel(0);
        setError("");
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setMapping(false);
    }
  };

  const [previewing, setPreviewing] = useState(false);
  const previewSample = async () => {
    setPreviewing(true);
    setError("");
    try {
      const res = await fetch(`${API_URL}/api/cms/admin/certificate-templates/${template.id}/preview`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ placeholders: items }),
      });
      if (!res.ok) throw new Error("Could not render a preview.");
      window.open(URL.createObjectURL(await res.blob()), "_blank");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-white" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-neutral-100 p-4">
          <h3 className="font-semibold">Adjust placement — “{template.name}”</h3>
          <button onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-neutral-400 hover:bg-neutral-100">✕</button>
        </div>
        <div className="grid flex-1 grid-cols-1 gap-4 overflow-auto p-4 lg:grid-cols-[1fr_280px]">
          <div>
            {template.fileType === "pdf" ? (
              <div className="space-y-3">
                <Notice tone="success">
                  Fields on a PDF template are <b>mapped automatically</b> from its text. Use <b>Preview with sample data</b> to see the result. The controls on the right fine-tune the selected field (size, colour, cover, and position), and <b>Auto-map fields</b> re-detects them.
                </Notice>
                <Button variant="secondary" disabled={mapping} onClick={autoMap}>
                  {mapping ? "Detecting…" : "Auto-map fields"}
                </Button>
                {items.length === 0 && (
                  <p className="text-sm text-neutral-500">No fields are mapped yet. Click <b>Auto-map fields</b> to detect them from the PDF text, or add fields on the right and set their position with the X / Y controls.</p>
                )}
              </div>
            ) : (
              <div ref={boxRef} className="relative mx-auto select-none overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50" style={{ aspectRatio: `${template.width || 1.6}/${template.height || 1}`, containerType: "size" }} onClick={(e) => current && setItems((xs) => xs.map((x, i) => (i === sel ? { ...x, ...pointToPct(e.clientX, e.clientY) } : x)))}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {url && <img src={url} alt="" className="pointer-events-none absolute inset-0 h-full w-full object-contain" />}
                {items.map((p, i) => (
                  <div
                    key={i}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      setSel(i);
                      drag.current = i;
                    }}
                    className={cx("absolute cursor-move", i === sel ? "outline outline-2 outline-[#ff5e00]" : "outline-dotted outline-1 outline-neutral-400")}
                    style={{
                      left: `${p.xPct * 100}%`,
                      top: `${p.yPct * 100}%`,
                      // Anchor exactly like the PDF: horizontally by align, vertically centred on the point.
                      transform: `translate(${p.align === "center" ? "-50%" : p.align === "right" ? "-100%" : "0"}, -50%)`,
                      fontSize: `${Math.max(p.sizePct * 100, 1.5)}cqh`,
                      color: p.color,
                      fontWeight: p.bold ? 700 : 400,
                      fontFamily: p.font === "montserrat" ? "'Montserrat', Helvetica, Arial, sans-serif" : "Helvetica, Arial, sans-serif",
                      lineHeight: 1,
                      whiteSpace: "nowrap",
                      backgroundColor: p.cover ? p.coverColor ?? "#000000" : "transparent",
                      padding: p.cover
                        ? `${p.coverH && p.coverH > 0 ? `${Math.max(0, (p.coverH - p.sizePct) * 50)}cqh` : "0.35em"} calc(0.3em + ${(p.coverPad ?? 0) * 50}cqw)`
                        : "0",
                    }}
                  >
                    {SAMPLE[p.field]}
                  </div>
                ))}
              </div>
            )}
            <p className="mt-2 text-xs text-neutral-400">Each field is shown at the exact size and spot it will print. Click the template to move the selected field, or drag it. Use “Preview with sample data” to confirm.</p>
          </div>

          <div className="space-y-4">
            <div>
              <p className="text-sm font-medium">Add a field</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {ALL_FIELDS.filter((f) => !used.has(f)).map((f) => (
                  <button key={f} onClick={() => addField(f)} className="rounded-full border border-neutral-200 px-2.5 py-1 text-xs hover:bg-neutral-50">
                    + {FIELD_LABEL[f]}
                  </button>
                ))}
              </div>
            </div>
            {items.length > 0 && (
              <div>
                <p className="text-sm font-medium">Fields</p>
                <div className="mt-2 space-y-1">
                  {items.map((p, i) => (
                    <button key={i} onClick={() => setSel(i)} className={cx("block w-full rounded-lg px-2.5 py-1.5 text-left text-sm", i === sel ? "bg-orange-50 text-[#c74a00]" : "hover:bg-neutral-50")}>
                      {FIELD_LABEL[p.field]}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {current && (
              <div className="space-y-2 rounded-2xl bg-[#f7f7f9] p-3 text-sm">
                <p className="font-medium">{FIELD_LABEL[current.field]}</p>
                <label className="flex items-center justify-between gap-2" title="Horizontal position of the field, as a percentage across the certificate.">
                  <span>X&nbsp;%</span>
                  <span className="flex items-center gap-2">
                    <input type="range" min={0} max={100} value={Math.round(current.xPct * 100)} onChange={(e) => patch({ xPct: Number(e.target.value) / 100 })} />
                    <span className="w-7 text-right tabular-nums text-neutral-500">{Math.round(current.xPct * 100)}</span>
                  </span>
                </label>
                <label className="flex items-center justify-between gap-2" title="Vertical position of the field, as a percentage down the certificate.">
                  <span>Y&nbsp;%</span>
                  <span className="flex items-center gap-2">
                    <input type="range" min={0} max={100} value={Math.round(current.yPct * 100)} onChange={(e) => patch({ yPct: Number(e.target.value) / 100 })} />
                    <span className="w-7 text-right tabular-nums text-neutral-500">{Math.round(current.yPct * 100)}</span>
                  </span>
                </label>
                <label className="flex items-center justify-between gap-2">
                  <span>Size</span>
                  <span className="flex items-center gap-2">
                    <input type="range" min={1} max={10} value={pctToLevel(current.sizePct)} onChange={(e) => patch({ sizePct: levelToPct(Number(e.target.value)) })} />
                    <span className="w-5 text-right tabular-nums text-neutral-500">{pctToLevel(current.sizePct)}</span>
                  </span>
                </label>
                <label className="flex items-center justify-between gap-2">
                  Align
                  <select value={current.align} onChange={(e) => patch({ align: e.target.value as Placeholder["align"] })} className={cx(inputClass, "w-28 py-1")}>
                    <option value="left">Left</option>
                    <option value="center">Center</option>
                    <option value="right">Right</option>
                  </select>
                </label>
                <label className="flex items-center justify-between gap-2">
                  Colour
                  <input type="color" value={current.color} onChange={(e) => patch({ color: e.target.value })} className="h-7 w-10 rounded" />
                </label>
                <label className="flex items-center justify-between gap-2">
                  Bold
                  <input type="checkbox" checked={current.bold} onChange={(e) => patch({ bold: e.target.checked })} className="h-4 w-4 accent-[#ff5e00]" />
                </label>
                <label className="flex items-center justify-between gap-2" title="Typeface. Montserrat matches the Edutou certificate design.">
                  Font
                  <select value={current.font ?? "helvetica"} onChange={(e) => patch({ font: e.target.value as "helvetica" | "montserrat" })} className={cx(inputClass, "h-8 w-32 py-0")}>
                    <option value="helvetica">Helvetica</option>
                    <option value="montserrat">Montserrat</option>
                  </select>
                </label>
                <label className="flex items-center justify-between gap-2" title="Shrink the text so a long value still fits the width. Off = keep the size you set.">
                  Shrink to fit
                  <input type="checkbox" checked={current.fit !== false} onChange={(e) => patch({ fit: e.target.checked })} className="h-4 w-4 accent-[#ff5e00]" />
                </label>
                <label className="flex items-center justify-between gap-2" title="Paint a box behind the text to hide placeholder text printed into the template (e.g. a baked-in NAME).">
                  Cover behind
                  <input type="checkbox" checked={!!current.cover} onChange={(e) => patch({ cover: e.target.checked })} className="h-4 w-4 accent-[#ff5e00]" />
                </label>
                {current.cover && (
                  <>
                    <label className="flex items-center justify-between gap-2">
                      Cover colour
                      <input type="color" value={current.coverColor ?? "#000000"} onChange={(e) => patch({ coverColor: e.target.value })} className="h-7 w-10 rounded" />
                    </label>
                    <label className="flex items-center justify-between gap-2" title="Widen the cover box to hide a longer baked-in label.">
                      Cover width
                      <input type="range" min={0} max={40} value={Math.round((current.coverPad ?? 0) * 100)} onChange={(e) => patch({ coverPad: Number(e.target.value) / 100 })} />
                    </label>
                    <label className="flex items-center justify-between gap-2" title="Height of the cover box. Auto matches the text; increase to hide a taller baked-in word.">
                      Cover height
                      <input type="range" min={0} max={20} value={Math.round((current.coverH ?? 0) * 100)} onChange={(e) => patch({ coverH: Number(e.target.value) / 100 })} />
                    </label>
                  </>
                )}
                <Button size="sm" variant="danger" onClick={removeCurrent}>
                  Remove field
                </Button>
              </div>
            )}
          </div>
        </div>
        {error && (
          <div className="px-4">
            <Notice tone="error">{error}</Notice>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 border-t border-neutral-100 p-4">
          <div className="flex gap-2">
            <Button variant="secondary" disabled={previewing} onClick={previewSample}>
              {previewing ? "Rendering…" : "Preview with sample data"}
            </Button>
            <Button
              variant="ghost"
              title="Copy the exact field positions as text, to reuse on another template."
              onClick={() => navigator.clipboard?.writeText(JSON.stringify(items)).then(() => setError("Positions copied to clipboard."))}
            >
              Copy positions
            </Button>
            <Button
              variant="ghost"
              title="Paste field positions that were copied earlier."
              onClick={() => {
                const text = window.prompt("Paste field positions (JSON):");
                if (!text) return;
                try {
                  const parsed = JSON.parse(text);
                  if (!Array.isArray(parsed)) throw new Error("not a list");
                  setItems(parsed as Placeholder[]);
                  setSel(0);
                  setError("");
                } catch {
                  setError("That doesn't look like valid field positions.");
                }
              }}
            >
              Paste positions
            </Button>
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={save}>
              {busy ? "Saving…" : "Save placement"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
