import { ChevronDown, ChevronUp, CornerDownRight, FolderOpen, Link2, Maximize2, Minimize2, MoreVertical, Paperclip, Plus, Send, Sparkles, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useCompany } from "../../lib/company";
import { amount, date, isoDay, toNumber } from "../../lib/format";
import { navigate } from "../../lib/router";
import { useResource, useSession } from "../../lib/session";
import { newId, saveLocal, TXN_LABELS, useLocalCollection, useTxnIndex } from "../../lib/txn";
import type { ArInvoiceList } from "../../lib/types";
import type { UsersPayload } from "../../lib/users";
import { yup } from "../../lib/validation";
import { useFeedback } from "../feedback";
import { Select } from "../Select";
import { fileSize, TField, useValidation } from "./TxnKit";

/* ── Tasks ─────────────────────────────────────────────── */

export type Task = {
  id: string;
  name: string;
  description: string;
  assignee: string;
  dueDate: string;
  priority: "" | "LOW" | "MEDIUM" | "HIGH";
  recurring: boolean;
  frequency: "DAILY" | "WEEKLY" | "MONTHLY";
  links: Array<{ id: string; label: string }>;
  files: Array<{ name: string; size: number }>;
  done: boolean;
  createdAt: string;
};

export function useTasks() {
  return useLocalCollection<Task>("tasks");
}

export function saveTask(t: Task) {
  saveLocal("tasks", t);
}

export function AddTaskDrawer({ onClose }: { onClose: () => void }) {
  const { toast } = useFeedback();
  const index = useTxnIndex();
  const v = useValidation();
  const [form, setForm] = useState({ name: "", description: "", assignee: "", dueDate: isoDay(), priority: "" as Task["priority"], recurring: false, frequency: "WEEKLY" as Task["frequency"] });
  const [links, setLinks] = useState<Task["links"]>([]);
  const [files, setFiles] = useState<Task["files"]>([]);
  const [linksOpen, setLinksOpen] = useState(true);
  const [filesOpen, setFilesOpen] = useState(true);
  const [picking, setPicking] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const set = <K extends keyof typeof form>(k: K, val: (typeof form)[K]) => (setForm((f) => ({ ...f, [k]: val })), v.clear(k));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const schema = yup.object({
    name: yup.string().trim().required("Give the task a name").max(120, "Use 120 characters or fewer"),
    description: yup.string().max(2000, "Use 2,000 characters or fewer"),
    dueDate: yup
      .string()
      .required("Choose a due date")
      .test("past", "Due date can't be in the past", (val) => !val || val >= isoDay()),
  });

  const team = useResource<UsersPayload>("/api/v1/users");
  const people = (team.data?.users ?? []).filter((u) => u.status === "ACTIVE");

  async function save() {
    if (!(await v.validate(schema, form))) return;
    saveTask({ id: newId(), ...form, name: form.name.trim(), links, files, done: false, createdAt: new Date().toISOString() });
    toast(`Task "${form.name.trim()}" added`);
    onClose();
  }

  const recordOptions = useMemo(() => index.slice(0, 200).map((r) => ({ value: r.id, label: `${TXN_LABELS[r.kind]} ${r.number ? `#${r.number}` : ""} · ${r.party || "—"}`, hint: date(r.date) })), [index]);

  return createPortal(
    <>
      <div className="side-panel-backdrop" onClick={onClose} />
      <aside className="side-panel" role="dialog" aria-modal="true" aria-label="Add task">
        <div className="side-panel-head">
          <h2>Add task</h2>
          <button type="button" className="txn-icon" aria-label="Close" onClick={onClose}>
            <X size={24} />
          </button>
        </div>
        <div className="side-panel-body">
          <TField label="Task name" required error={v.errors.name}>
            <input className="txn-input" value={form.name} autoFocus onChange={(e) => set("name", e.target.value)} />
          </TField>
          <TField label="Description" error={v.errors.description}>
            <textarea className="txn-textarea" rows={4} value={form.description} onChange={(e) => set("description", e.target.value)} />
          </TField>
          <TField label="Assign to" className="w-md">
            <Select value={form.assignee} onChange={(a) => set("assignee", a)} options={people.map((u) => ({ value: u.email, label: u.name }))} placeholder="Select one" />
          </TField>
          <TField label="Due date" required error={v.errors.dueDate} className="w-md">
            <input className="txn-input" type="date" min={isoDay()} value={form.dueDate} onChange={(e) => set("dueDate", e.target.value)} />
          </TField>
          <TField label="Priority" className="w-md">
            <Select
              value={form.priority}
              onChange={(p) => set("priority", p as Task["priority"])}
              searchable={false}
              options={[
                { value: "", label: "-" },
                { value: "LOW", label: "Low" },
                { value: "MEDIUM", label: "Medium" },
                { value: "HIGH", label: "High" },
              ]}
            />
          </TField>
          <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: "var(--fs-xl)" }}>
            Recurring task
            <button type="button" role="switch" aria-checked={form.recurring} aria-label="Recurring task" className={`txn-toggle ${form.recurring ? "on" : ""}`} onClick={() => set("recurring", !form.recurring)} />
          </div>
          {form.recurring ? (
            <TField label="Repeats" className="w-md">
              <Select
                value={form.frequency}
                onChange={(f) => set("frequency", f as Task["frequency"])}
                searchable={false}
                options={[
                  { value: "DAILY", label: "Daily" },
                  { value: "WEEKLY", label: "Weekly" },
                  { value: "MONTHLY", label: "Monthly" },
                ]}
              />
            </TField>
          ) : null}
          <section className="side-panel-section">
            <button type="button" className="side-sec-toggle" onClick={() => setLinksOpen((o) => !o)} aria-expanded={linksOpen}>
              Linked records ({links.length}) {linksOpen ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
            </button>
            {linksOpen ? (
              <>
                {links.length ? (
                  <ul className="task-links" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                    {links.map((l) => (
                      <li key={l.id}>
                        {l.label}
                        <button type="button" className="txn-icon sm" aria-label={`Unlink ${l.label}`} onClick={() => setLinks((ls) => ls.filter((x) => x.id !== l.id))}>
                          <X size={14} />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {picking ? (
                  <Select
                    value=""
                    onChange={(id) => {
                      const o = recordOptions.find((r) => r.value === id);
                      if (o && !links.some((l) => l.id === id)) setLinks((ls) => [...ls, { id, label: o.label }]);
                      setPicking(false);
                    }}
                    options={recordOptions}
                    placeholder="Find a transaction"
                    searchable
                    emptyText="No saved transactions yet"
                  />
                ) : (
                  <button type="button" className="txn-link" style={{ fontSize: "var(--fs-xl)" }} onClick={() => setPicking(true)}>
                    <Link2 size={22} /> Link a record
                  </button>
                )}
              </>
            ) : null}
          </section>
        </div>
        <div className="side-panel-foot">
          <button type="button" className="txn-btn-primary" style={{ fontSize: "var(--fs-xl)", fontWeight: 750 }} onClick={() => void save()}>
            Save
          </button>
        </div>
      </aside>
    </>,
    document.body,
  );
}
