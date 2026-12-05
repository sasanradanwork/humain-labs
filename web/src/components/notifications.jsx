/**
 * The bell in the header, and what sits behind it.
 *
 * Only one thing arrives here today: somebody has said they supervise you. That is a claim
 * about you which shows on your page as much as theirs, so it waits for your answer rather
 * than appearing and leaving you to find it. The list is worked out from the records
 * themselves, so a request can't outlive what it is about — withdraw the entry and the
 * notification goes with it.
 */
import { useEffect, useRef, useState } from "react";
import { AUTH, S } from "../lib/store.js";
import { useUI } from "../lib/ui.jsx";
import { Avatar } from "./ui.jsx";
import { researcherHref } from "./cards.jsx";

const Bell = ({ ringing }) => (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M18 8a6 6 0 0 0-12 0c0 6-2 7-2 7h16s-2-1-2-7Z" />
    <path d="M10.3 20a2 2 0 0 0 3.4 0" />
    {ringing && <path d="M20.5 5.5a9 9 0 0 0-1.6-2.3M3.5 5.5a9 9 0 0 1 1.6-2.3" opacity=".7" />}
  </svg>
);

export function Notifications() {
  const { backend, toast } = useUI();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const box = useRef(null);
  const list = AUTH.researcher ? S.notifications || [] : [];

  // Clicking away or pressing Escape closes it, the way every other menu on the page does.
  useEffect(() => {
    if (!open) return;
    const away = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    const key = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  if (!AUTH.researcher) return null;

  const answer = async (n, action) => {
    setBusy(n.id);
    try {
      await backend.answerSupervision(n.from.id, action);
      toast(
        action === "accept"
          ? `${n.from.name} now shows as your supervisor.`
          : `Declined. ${n.from.name} won't be listed as your supervisor.`
      );
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="bell-wrap" ref={box}>
      <button
        className={"btn icon-btn bell" + (list.length ? " has" : "")}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={list.length ? `Notifications: ${list.length} waiting` : "Notifications: nothing waiting"}
        title="Notifications"
        onClick={() => setOpen((v) => !v)}
      >
        <Bell ringing={list.length > 0} />
        {list.length > 0 && <span className="bell-count">{list.length > 9 ? "9+" : list.length}</span>}
      </button>
      {open && (
        <div className="bell-panel" role="dialog" aria-label="Notifications">
          <h2>Notifications</h2>
          {!list.length ? (
            <p className="small soft bell-none">Nothing waiting on you.</p>
          ) : (
            <ul className="bell-list">
              {list.map((n) => (
                <li key={n.id}>
                  <Avatar name={n.from.name} size={34} />
                  <div className="bell-body">
                    <p>
                      {n.from.visibility === "public" ? (
                        <a href={researcherHref(n.from)} onClick={() => setOpen(false)}>
                          <strong>{n.from.name}</strong>
                        </a>
                      ) : (
                        <strong>{n.from.name}</strong>
                      )}{" "}
                      says they supervise you as <strong>{n.role}</strong>.
                    </p>
                    {n.from.institution && <p className="small soft">{n.from.institution}</p>}
                    <div className="bell-actions">
                      <button className="btn btn-solid small" disabled={busy === n.id} onClick={() => answer(n, "accept")}>
                        {busy === n.id ? "Saving…" : "Yes, they do"}
                      </button>
                      <button className="btn small" disabled={busy === n.id} onClick={() => answer(n, "decline")}>
                        No
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
