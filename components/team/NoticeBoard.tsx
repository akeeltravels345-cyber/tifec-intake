"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import EmojiPicker from "@/components/EmojiPicker";
import Link from "next/link";
import { prepareUpload } from "@/lib/imageUpload";

interface Ack { name: string; response: string }
interface NImg { docId: string; name: string | null }
interface N { id: string; title: string; body: string; eventAt: string | null; pinned: boolean; createdAt: string; authorId: string; author: string; askAck: boolean; acks: Ack[]; iAcked: boolean; images?: NImg[] }
// An image being composed (not yet posted).
interface ImgDraft { id: string; base64: string; mime: string; name: string | null; url: string }
const rid = () => Math.random().toString(36).slice(2);
const imgSrc = (docId: string) => `/api/comms/ticket-image/${docId}`;

/** The attached images on a notice, shown as a tap-to-enlarge grid. */
function NoticeImages({ images }: { images?: NImg[] }) {
  if (!images || images.length === 0) return null;
  const one = images.length === 1;
  return (
    <div style={{ display: "grid", gridTemplateColumns: one ? "1fr" : "repeat(auto-fill, minmax(150px, 1fr))", gap: 8, margin: "12px 0 4px" }}>
      {images.map((im) => (
        <a key={im.docId} href={imgSrc(im.docId)} target="_blank" rel="noreferrer" title={im.name || "Open full size"} style={{ display: "block", borderRadius: 12, overflow: "hidden", border: "1px solid var(--line, #e6ecea)", background: "var(--card, #fff)" }}>
          <img src={imgSrc(im.docId)} alt={im.name || "Notice image"} loading="lazy" style={{ display: "block", width: "100%", height: one ? "auto" : 170, maxHeight: one ? 440 : 170, objectFit: one ? "contain" : "cover" }} />
        </a>
      ))}
    </div>
  );
}

const initials = (name: string) => {
  const p = name.replace(/\(.*?\)/g, "").split(/\s+/).filter((w) => w && !/^(dr|mrs|mr|ms|miss)\.?$/i.test(w));
  return ((p[0]?.[0] ?? "") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase() || "?";
};
/** Live "in 2d 3h" / "in 14m" / "happening now" for a meeting time. */
function countdown(iso: string, now: number): string {
  const diff = new Date(iso).getTime() - now;
  if (diff <= 0) return diff > -3600000 ? "happening now" : "just passed";
  const mins = Math.floor(diff / 60000);
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  if (d > 0) return `in ${d}d ${h}h`;
  if (h > 0) return `in ${h}h ${m}m`;
  return `in ${m}m`;
}

/** ISO timestamp → the value a <input type="datetime-local"> expects. */
const toLocalInput = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const when = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const meetingWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });

async function post(body: Record<string, unknown>) {
  const res = await fetch("/api/comms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Failed");
}

export default function NoticeBoard({ notices, canPost, meId = "", isAdmin = false }: { notices: N[]; canPost: boolean; meId?: string; isAdmin?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [eventAt, setEventAt] = useState("");
  const [pinned, setPinned] = useState(false);
  const [askAck, setAskAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [imgs, setImgs] = useState<ImgDraft[]>([]);   // images on a new notice
  const [eImgs, setEImgs] = useState<ImgDraft[]>([]);  // images being added while editing
  const [filter, setFilter] = useState<"all" | "nod" | "meet">("all");

  // Read picked image files, shrink them, and add to the given draft list (max 8).
  async function addImgs(list: FileList | null, setter: React.Dispatch<React.SetStateAction<ImgDraft[]>>) {
    if (!list) return;
    for (const f of Array.from(list)) {
      if (!f.type.startsWith("image/")) { setError(`"${f.name}" isn't an image.`); continue; }
      try {
        const p = await prepareUpload(f);
        if (!p.base64) { setError(`Couldn't read "${f.name}".`); continue; }
        setter((x) => (x.length >= 8 ? x : [...x, { id: rid(), base64: p.base64, mime: p.mime, name: p.name, url: `data:${p.mime};base64,${p.base64}` }]));
      } catch { setError(`Couldn't add "${f.name}".`); }
    }
  }
  // Live clock for meeting countdowns (client-only, so no hydration mismatch).
  const [now, setNow] = useState(0);
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);
  // Inline edit of an existing notice.
  const [editId, setEditId] = useState<string | null>(null);
  const [eTitle, setETitle] = useState("");
  const [eBody, setEBody] = useState("");
  const [eEventAt, setEEventAt] = useState("");
  const [ePinned, setEPinned] = useState(false);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);

  // Only the person who posted a notice, or an admin, may change it.
  const canManage = (n: N) => n.authorId === meId || isAdmin;

  function startEdit(n: N) {
    setEditId(n.id); setETitle(n.title); setEBody(n.body); setEEventAt(toLocalInput(n.eventAt)); setEPinned(n.pinned); setEImgs([]); setError("");
  }
  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !editId) return;
    setBusy(true); setError("");
    try {
      await post({ action: "notice:edit", id: editId, title: eTitle, body: eBody, eventAt: eEventAt, pinned: ePinned, images: eImgs.map((d) => ({ base64: d.base64, mime: d.mime, name: d.name })) });
      setEditId(null); setEImgs([]); router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Failed"); }
    finally { setBusy(false); }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      await post({ action: "notice:create", title, body, eventAt, pinned, askAck, images: imgs.map((d) => ({ base64: d.base64, mime: d.mime, name: d.name })) });
      setTitle(""); setBody(""); setEventAt(""); setPinned(false); setAskAck(false); setImgs([]); setOpen(false);
      router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Failed"); }
    finally { setBusy(false); }
  }

  async function ack(id: string, response: string) {
    try { await post({ action: "notice:ack", id, response }); router.refresh(); } catch { /* shown on next load */ }
  }
  // Confirm you've seen a notice — it drops off your own board (still there for
  // everyone else). The person who posted it keeps it, so they can manage it.
  const isAuthor = (n: N) => n.authorId === meId;
  async function dismiss(id: string) {
    try { await post({ action: "notice:dismiss", id }); router.refresh(); } catch { /* shown on next load */ }
  }
  const filtered = notices.filter((n) => (filter === "nod" ? n.askAck && !n.iAcked : filter === "meet" ? !!n.eventAt : true));
  const nodCount = notices.filter((n) => n.askAck && !n.iAcked).length;

  async function remove(id: string) {
    try { await post({ action: "notice:delete", id }); router.refresh(); } catch { /* shown on next load */ }
  }

  return (
    <>
      <div className="tm-head">
        <div>
          <h1 className="tm-h1">Notice board</h1>
          <p className="tm-sub">Announcements for everyone at Demo Practice.{isAdmin && <> · <Link href="/team/email-log" className="tm-editlink">Email delivery</Link></>}</p>
        </div>
        {canPost && <button className="tm-cta" onClick={() => setOpen(!open)}>{open ? "Cancel" : "Post a notice"}</button>}
      </div>

      {canPost && open && (
        <form className="tm-card tm-form" onSubmit={submit}>
          <label className="tm-l" htmlFor="nt">Title</label>
          <input id="nt" className="tm-in" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Staff meeting on Thursday" />

          <label className="tm-l" htmlFor="nb">Notice</label>
          <div className="tm-fieldwrap">
            <textarea ref={bodyRef} id="nb" className="tm-in" rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What does everyone need to know?" />
            <div className="tm-fieldemj"><EmojiPicker targetRef={bodyRef} onInsert={setBody} /></div>
          </div>

          <div className="tm-row">
            <div style={{ flex: 1 }}>
              <label className="tm-l" htmlFor="ne">Meeting date &amp; time <span className="tm-opt">optional</span></label>
              <input id="ne" className="tm-in" type="datetime-local" value={eventAt} onChange={(e) => setEventAt(e.target.value)} />
            </div>
            <label className="tm-check">
              <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
              Pin to the top
            </label>
            <label className="tm-check">
              <input type="checkbox" checked={askAck} onChange={(e) => setAskAck(e.target.checked)} />
              Ask everyone to acknowledge
            </label>
          </div>

          <label className="tm-l">Images <span className="tm-opt">optional</span></label>
          <input className="tm-in" type="file" accept="image/*" multiple onChange={(e) => { addImgs(e.target.files, setImgs); e.target.value = ""; }} />
          {imgs.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "8px 0 2px" }}>
              {imgs.map((d) => (
                <div key={d.id} style={{ position: "relative" }}>
                  <img src={d.url} alt={d.name || ""} style={{ width: 76, height: 76, objectFit: "cover", borderRadius: 8, border: "1px solid var(--line, #e6ecea)" }} />
                  <button type="button" onClick={() => setImgs((x) => x.filter((i) => i.id !== d.id))} title="Remove" style={{ position: "absolute", top: -7, right: -7, width: 20, height: 20, borderRadius: "50%", border: "none", background: "#1c2a31", color: "#fff", cursor: "pointer", fontSize: 13, lineHeight: "20px", padding: 0 }}>×</button>
                </div>
              ))}
            </div>
          )}

          {error && <p className="tm-err">{error}</p>}
          <div className="tm-actions">
            <button className="tm-cta" type="submit" disabled={busy || !title.trim() || !body.trim()}>{busy ? "Posting..." : "Post notice"}</button>
          </div>
        </form>
      )}

      <div className="tm-tabs2">
        <button className={`tm-tab2 ${filter === "all" ? "on" : ""}`} onClick={() => setFilter("all")}>All ({notices.length})</button>
        <button className={`tm-tab2 ${filter === "nod" ? "on" : ""}`} onClick={() => setFilter("nod")}>Needs your nod ({nodCount})</button>
        <button className={`tm-tab2 ${filter === "meet" ? "on" : ""}`} onClick={() => setFilter("meet")}>Meetings ({notices.filter((n) => n.eventAt).length})</button>
      </div>

      {filtered.length === 0 ? (
        <div className="tm-card tm-empty">
          <div className="big">{filter === "nod" ? "Nothing needs your nod" : filter === "meet" ? "No meetings scheduled" : "Nothing on the board"}</div>
          <div className="small">{canPost ? "Post the first notice and everyone will see it here." : "Notices from the practice will appear here."}</div>
        </div>
      ) : (
        <div className="tm-notices">
          {filtered.map((n) => editId === n.id ? (
            <form key={n.id} className="tm-card tm-form" onSubmit={saveEdit}>
              <label className="tm-l">Title</label>
              <input className="tm-in" value={eTitle} onChange={(e) => setETitle(e.target.value)} />
              <label className="tm-l">Notice</label>
              <textarea className="tm-in" rows={4} value={eBody} onChange={(e) => setEBody(e.target.value)} />
              <div className="tm-row">
                <div style={{ flex: 1 }}>
                  <label className="tm-l">Meeting date &amp; time <span className="tm-opt">optional</span></label>
                  <input className="tm-in" type="datetime-local" value={eEventAt} onChange={(e) => setEEventAt(e.target.value)} />
                </div>
                <label className="tm-check"><input type="checkbox" checked={ePinned} onChange={(e) => setEPinned(e.target.checked)} /> Pin</label>
              </div>
              {n.images && n.images.length > 0 && (
                <>
                  <label className="tm-l">Current images</label>
                  <NoticeImages images={n.images} />
                </>
              )}
              <label className="tm-l">Add images <span className="tm-opt">optional</span></label>
              <input className="tm-in" type="file" accept="image/*" multiple onChange={(e) => { addImgs(e.target.files, setEImgs); e.target.value = ""; }} />
              {eImgs.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "8px 0 2px" }}>
                  {eImgs.map((d) => (
                    <div key={d.id} style={{ position: "relative" }}>
                      <img src={d.url} alt={d.name || ""} style={{ width: 76, height: 76, objectFit: "cover", borderRadius: 8, border: "1px solid var(--line, #e6ecea)" }} />
                      <button type="button" onClick={() => setEImgs((x) => x.filter((i) => i.id !== d.id))} title="Remove" style={{ position: "absolute", top: -7, right: -7, width: 20, height: 20, borderRadius: "50%", border: "none", background: "#1c2a31", color: "#fff", cursor: "pointer", fontSize: 13, lineHeight: "20px", padding: 0 }}>×</button>
                    </div>
                  ))}
                </div>
              )}
              {error && <p className="tm-err">{error}</p>}
              <div className="tm-actions">
                <button className="tm-cta" type="submit" disabled={busy || !eTitle.trim() || !eBody.trim()}>{busy ? "Saving…" : "Save changes"}</button>
                <button className="tm-ghost" type="button" onClick={() => { setEditId(null); setEImgs([]); setError(""); }}>Cancel</button>
              </div>
            </form>
          ) : (
            <article key={n.id} className={`tm-card tm-notice ${n.pinned ? "pin" : ""}`}>
              <div className="tm-nhead">
                <h2 className="tm-nt">{n.pinned && <span className="tm-pin">Pinned</span>}{n.title}</h2>
                {canManage(n) && (
                  <div className="tm-nactions">
                    {confirmDel === n.id ? (
                      <>
                        <span className="tm-delq">Delete?</span>
                        <button className="tm-del" onClick={() => remove(n.id)}>Yes</button>
                        <button className="tm-ghost" onClick={() => setConfirmDel(null)}>No</button>
                      </>
                    ) : (
                      <>
                        <button className="tm-editlink" onClick={() => startEdit(n)}>Edit</button>
                        <button className="tm-del" onClick={() => setConfirmDel(n.id)}>Remove</button>
                      </>
                    )}
                  </div>
                )}
              </div>
              {n.eventAt && <div className="tm-meet">📅 {meetingWhen(n.eventAt)}{now > 0 && <span className="tm-countdown"> · {countdown(n.eventAt, now)}</span>}</div>}
              <p className="tm-nb">{n.body}</p>
              <NoticeImages images={n.images} />
              <div className="tm-nfoot">{n.author} · {when(n.createdAt)}</div>
              {n.askAck ? (
                <div className="tm-ackrow">
                  <div className="tm-acks">
                    {n.acks.slice(0, 6).map((a, i) => <span key={i} className="tm-ackav" title={`${a.name}: ${a.response}`}>{initials(a.name)}</span>)}
                    <span className="tm-ackcount">{n.acks.length === 0 ? "No one yet" : `${n.acks.length} confirmed`}</span>
                  </div>
                  {isAuthor(n)
                    ? null
                    : n.iAcked
                      ? <span className="tm-acked">✓ You&apos;re in</span>
                      : <button className="tm-cta sm" type="button" onClick={() => ack(n.id, n.eventAt ? "I'll be there" : "Got it")}>{n.eventAt ? "I'll be there" : "Got it"}</button>}
                </div>
              ) : (!isAuthor(n) && (
                <div className="tm-ackrow">
                  <span className="tm-ackcount">Seen it?</span>
                  <button className="tm-ghost sm" type="button" onClick={() => dismiss(n.id)}>Got it, hide</button>
                </div>
              ))}
            </article>
          ))}
        </div>
      )}
    </>
  );
}
