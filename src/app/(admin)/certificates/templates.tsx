"use client";

import { useEffect, useRef, useState } from "react";
import { api, API_URL, errorText, json } from "@/lib/api";
import { Button, cx, Notice } from "@/components/ui";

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
export function Templates({ templates, onChange }: { templates: Template[]; onChange: () => void }) {
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [remapId, setRemapId] = useState("");

  // Re-detect the fields from the template's own PDF text and save them. Fixes a
  // template mapped by an older build, and reports exactly why if detection fails.
  const remap = async (id: string) => {
    setRemapId(id);
    setError("");
    setNote("");
    try {
      const r = (await api(`/api/cms/admin/certificate-templates/${id}/auto-map`, json("POST"))) as { data?: { detectedFields?: Field[] } };
      const fields = r?.data?.detectedFields ?? [];
      setNote(`Re-mapped ${fields.length} field${fields.length === 1 ? "" : "s"}: ${fields.map((f) => FIELD_LABEL[f]).join(", ")}. Preview it or generate — it will be correct now.`);
      onChange();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setRemapId("");
    }
  };

  return (
    <section className={cx(SURFACE, "mt-4")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Certificate templates</h2>
          <p className="mt-1 text-sm text-neutral-500">
            Upload your certificate design as a <b>PDF</b> (the Canva/Word export, with its labels like <i>NAME</i> and <i>Certificate&nbsp;ID:</i>). Fields are <b>mapped automatically</b> — the name, certificate ID and course code are detected, matched to the design&apos;s own font and colour, and reused for every student. Just upload the template and use it in Bulk certificate generation.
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
                  <Button size="sm" variant="ghost" disabled={remapId === t.id} onClick={() => remap(t.id)}>
                    {remapId === t.id ? "Re-mapping…" : "Re-map"}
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
        onNote(`Template uploaded. Auto-mapped ${d.detectedFields.length} field${d.detectedFields.length === 1 ? "" : "s"}: ${d.detectedFields.map((f) => FIELD_LABEL[f]).join(", ")}. It's ready to use in Bulk certificate generation.`);
      } else {
        onNote("Template uploaded. Tip: for automatic field mapping, upload the PDF export (not a PNG/JPG) so its NAME and Certificate ID labels can be detected.");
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
