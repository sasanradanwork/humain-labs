/**
 * The bell in the header, and what sits behind it.
 *
 * Two sorts of thing arrive. A supervision claim waits for an answer, because it is a claim
 * about you that shows on your page as much as the other person's. Everything else is news:
 * somebody applied to your study or pulled out of it, or your own application moved on or
 * was turned down. News is read and cleared; it asks nothing of you.
 *
 * The list is worked out from the records themselves, so a notification can't outlive what
 * it is about — withdraw the entry and the notification goes with it.
 */
import { useEffect, useRef, useState } from "react";
import { AUTH, S } from "../lib/store.js";
import { fmtDate } from "../lib/util.js";
import { useUI, navigate } from "../lib/ui.jsx";
import { Avatar } from "./ui.jsx";
import { APP_STAGES, researcherHref } from "./cards.jsx";

// News rows carry a mark rather than a face: there is no one person behind "moved to
// Validation", and a stand-in avatar would imply there was.
const MARK = {
  // The researcher's two are about a person arriving or leaving; the participant's two
  // are about their own standing, so they are a tick and a cross.
  applied: { tone: "in", d: ["M8.6 4.4a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4Z", "M2.6 19.6c0-3.5 2.7-5.4 6-5.4s6 1.9 6 5.4", "M18.4 7.4v5.2M15.8 10h5.2"] },
  withdrew: { tone: "out", d: ["M8.6 4.4a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4Z", "M2.6 19.6c0-3.5 2.7-5.4 6-5.4s6 1.9 6 5.4", "M15.8 10h5.2"] },
  stage: { tone: "on", d: ["M4.6 12.6 9 17 19.4 6.6"] },
  ineligible: { tone: "out", d: ["M6.4 6.4 17.6 17.6M17.6 6.4 6.4 17.6"] },
};

const Mark = ({ kind }) => {
  const m = MARK[kind] || MARK.stage;
  return (
    <span className={"bell-mark bell-mark-" + m.tone} aria-hidden="true">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        {m.d.map((d, i) => <path key={i} d={d} />)}
      </svg>
    </span>
  );
};

// What each piece of news says, in the words the rest of the site uses.
function wording(n) {
  const title = n.study?.title || "a study";
  const many = (n.count || 1) > 1;
  if (n.kind === "applied")
    return [
      many ? <><strong>{n.count} people</strong> applied to {title}.</> : <><strong>{n.who}</strong> applied to {title}.</>,
      many ? "Review applications" : "Review the application",
    ];
  if (n.kind === "withdrew")
    return [
      many ? <><strong>{n.count} people</strong> withdrew from {title}.</> : <><strong>{n.who}</strong> withdrew from {title}.</>,
      "Open the study",
    ];
  if (n.kind === "stage") return [<>You've moved to <strong>{n.stageName || APP_STAGES[n.stage] || "the next stage"}</strong> on {title}.</>, "See what's next"];
  if (n.kind === "ineligible") return [<>You weren't eligible for {title}.</>, "See your applications"];
  return ["", ""];
}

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
  const list = AUTH.researcher || AUTH.participant ? S.notifications || [] : [];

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

  if (!AUTH.researcher && !AUTH.participant) return null;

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

  const open_ = (n) => {
    setOpen(false);
    // The route is "studies/<id>", the same one the study cards link to — "study/<id>"
    // is not a page, and sending somebody there was what made the bell look broken.
    const to =
      n.kind === "applied" || n.kind === "withdrew"
        ? n.study?.id
          ? `studies/${encodeURIComponent(n.study.id)}`
          : "dashboard"
        : "mine";
    navigate(to);
  };

  // Clearing is for news. Going to the thing it is about counts as reading it.
  const clear = async (n, then) => {
    setBusy(n.id);
    try {
      await backend.dismissNotification(n.id);
      if (then) open_(n);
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
              {list.map((n) => (n.kind !== "supervision" ? (
                <li key={n.id} className="bell-news">
                  {/* The X only puts the notification away. For an application still
                      waiting on a decision it settles nothing: those people stay on the
                      study, and the next one to apply brings the bell back. */}
                  <button
                    className="bell-x"
                    disabled={busy === n.id}
                    onClick={() => clear(n, false)}
                    aria-label={n.kind === "applied" ? "Dismiss this notice. The applications stay on your study." : "Dismiss this notification"}
                    title="Dismiss"
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
                      <path d="M6 6l12 12M18 6 6 18" />
                    </svg>
                  </button>
                  <Mark kind={n.kind} />
                  <div className="bell-body">
                    <p>{wording(n)[0]}</p>
                    {n.at && <p className="small soft">{fmtDate(n.at)}</p>}
                    <div className="bell-actions">
                      <button className="btn btn-solid small" disabled={busy === n.id} onClick={() => clear(n, true)}>
                        {wording(n)[1]}
                      </button>

                    </div>
                  </div>
                </li>
              ) : (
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
              )))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
