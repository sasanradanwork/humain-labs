// A researcher's own page: who they are, what they've published, the roles they hold,
// and where their work stood each year. Reached by opening a card in the directory.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Avatar, Flag, Icon, LinkedInLink, ScholarLink, Stem, VerificationLevel } from "../components/ui.jsx";
import { HlgBadge } from "../components/hlg.jsx";
import { CardPattern } from "../components/guilloche.jsx";
import { InterestGraph } from "../components/interests.jsx";
import { CareerSpans, PercentileTicks, PointsCurves, PointsMix, PubFigures, ordinal } from "../components/charts.jsx";
import { AUTH, S, byId, groupCountOf, groupsOf, role } from "../lib/store.js";
import { supervisionAgreed } from "../lib/backends.js";
import { DISCIPLINES, PUB_KINDS } from "../lib/lists.js";
import { fmtDate, gidKey, isOpen, plural, pubKind } from "../lib/util.js";
import { usePhoto } from "../lib/photos.js";
import { navigate, useUI } from "../lib/ui.jsx";
import { groupHref, researcherHref } from "../components/cards.jsx";
import { ResearcherGate } from "./public.jsx";
import {
  ENDORSEMENT_POINTS, FIRST_AUTHOR_BONUS, PUBLICATION_POINTS, YEARS_SHOWN,
  hasEndorsed, history, leaderboard, standings,
} from "../lib/ranking.js";

/** Find a researcher from whatever the address bar holds: an HLR identifier, an id or a @handle. */
export function researcherByRef(ref) {
  if (!ref) return null;
  const key = gidKey(ref);
  const handle = String(ref).replace(/^@/, "").toLowerCase();
  return (
    S.researchers.find((r) => r.publicId && gidKey(r.publicId) === key) ||
    S.researchers.find((r) => r.id === ref) ||
    S.researchers.find((r) => (r.handle || "").toLowerCase() === handle) ||
    null
  );
}

export { researcherHref };

const thisYear = () => new Date().getFullYear();
// A role with no end year is one they still hold.
const span = (x) => (x.from ? `${x.from}–${x.to || "present"}` : x.to ? `until ${x.to}` : "");

/* ================= standing ================= */

/**
 * This year's standing, the years behind it, and the button to endorse.
 *
 * The whole formula is printed here rather than hidden: a ranking nobody can check is
 * not worth having, and a researcher should be able to see exactly what moved theirs.
 */
function Standing({ r }) {
  const { backend, toast } = useUI();
  const [busy, setBusy] = useState(false);
  const year = thisYear();
  const rows = history(S.researchers, r, year, YEARS_SHOWN);
  const now = rows[0];
  const me = AUTH.researcher;
  const own = me && me.id === r.id;
  const mine = hasEndorsed(r, year, me?.id);

  const endorse = async () => {
    if (!backend?.endorse) return;
    setBusy(true);
    try {
      await backend.endorse(r.id, year);
      toast(mine ? "Endorsement withdrawn." : `You've endorsed ${r.name} for ${year}.`);
    } catch (e) {
      toast(e.message || "That didn't work. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  // Nothing recorded in any of the years shown: a chart of five empty columns and a
  // table of zeroes says less than one sentence does, and takes a screen to say it.
  const blank = rows.every((x) => x.points === 0);
  if (blank)
    return (
      <section className="pcard">
        <h2>Standing</h2>
        <p className="soft">
          {own
            ? "Nothing recorded yet. Add your publications and your standing appears here, one year at a time."
            : `Nothing recorded for ${r.name.split(" ").slice(-1)[0]} in the last ${YEARS_SHOWN} years.`}
        </p>
        {!own && me && me.verified && !mine && (
          <div className="endorse-row">
            <button className="btn btn-blue" onClick={endorse} disabled={busy}>
              <Icon.check /> Endorse this work for {year}
            </button>
          </div>
        )}
        {own && (
          <div className="endorse-row">
            <a className="btn" href="#/profile/edit">
              <Icon.pencil /> Add publications
            </a>
          </div>
        )}
      </section>
    );

  // Last year is the only comparison worth making on the headline: a researcher's own
  // record, not the field's.
  const prev = rows[1];
  const delta = prev ? now.points - prev.points : null;
  const career = rows.reduce((t, x) => t + x.points, 0);

  return (
    <section className="pcard standing-card">
      <div className="sec-head">
        <h2>Standing</h2>
        <span className="stand-year">{year}</span>
      </div>

      {/* Each of the three answers a different question: how the score was built, what
          was done this year, and where that leaves them. */}
      <div className="stand-built st-tile">
        <div className="st-head">
          <h3>Points carried forward</h3>
          <p>Each source, added up across {YEARS_SHOWN} years</p>
        </div>
        <PointsCurves rows={rows} />
        <div className="st-figs">
          <div>
            <span className="st-k">This year</span>
            <b className="st-v">{now.points}</b>
            {delta != null && (
              <span className={"st-delta" + (delta > 0 ? " is-up" : delta < 0 ? " is-down" : "")}>
                {delta > 0 ? `+${delta}` : delta === 0 ? "level" : delta} on {prev.year}
              </span>
            )}
          </div>
          <div>
            <span className="st-k">Over {YEARS_SHOWN} years</span>
            <b className="st-v">{career}</b>
          </div>
        </div>
      </div>

      <div className="stand-row">
        <div className="stand-mix st-tile">
          <div className="st-head">
            <h3>This year's work</h3>
            <p>Share of this year's {now.points} points</p>
          </div>
          <PointsMix row={now} />
        </div>

        <div className="stand-rank st-tile">
          <div className="st-head">
            <h3>Where they rank</h3>
            <p>Percentile among ranked researchers</p>
          </div>
          <PercentileTicks rows={rows} />
          <p className="stand-rank-note">
            {now.percentile == null
              ? `Unranked for ${year}`
              : <>
                  {ordinal(now.rank)} of {plural(now.ranked, "ranked researcher", "ranked researchers")} in {year}
                </>}
          </p>
        </div>
      </div>
      <p className="small soft rank-note">
        The percentile is a percentile rank: everyone who scored less, plus half of anyone tied with you. A year with nothing
        recorded is unranked rather than last.
      </p>

      <div className="endorse-row">
        {own ? (
          <span className="small soft">Colleagues can endorse your work here. You can't endorse yourself.</span>
        ) : !me ? (
          <span className="small soft">Researchers signed in to HumAIn Labs can endorse this work.</span>
        ) : !me.verified ? (
          <span className="small soft">Verify your institution email to endorse another researcher's work.</span>
        ) : (
          <>
            <button className={"btn" + (mine ? "" : " btn-blue")} onClick={endorse} disabled={busy}>
              <Icon.check /> {mine ? `Endorsed for ${year} — withdraw` : `Endorse this work for ${year}`}
            </button>
            <span className="small soft">One endorsement per researcher per year.</span>
          </>
        )}
      </div>
    </section>
  );
}

/**
 * Everything a researcher has held or been given, on one time axis. The four kinds keep
 * their own colour so the mix is readable at a glance; what is still running runs to the
 * present rather than stopping at a date.
 */
const XP_KINDS = ["Academic", "Research", "Membership", "Highlight"];
const XP_SHOWN = 6; // rows before "show more"; a career runs longer than a screen does
function Experience({ academic, research, memberships, highlights }) {
  const [all, setAll] = useState(false);
  const items = [
    ...academic.map((a) => ({ kind: "Academic", title: a.title, org: a.org, from: a.from, to: a.to })),
    ...research.map((a) => ({ kind: "Research", title: a.title, org: a.org, from: a.from, to: a.to })),
    ...memberships.map((m) => ({
      kind: "Membership",
      title: m.body,
      org: m.grade,
      from: m.since,
      to: null,
    })),
    ...highlights.map((h) => ({ kind: "Highlight", title: h.title, org: h.detail, at: h.year })),
  ]
    // Most recent first, and anything still running above anything that has ended.
    .sort((x, z) => (z.from || z.at || 0) - (x.from || x.at || 0));

  const present = XP_KINDS.filter((k) => items.some((i) => i.kind === k));
  const datable = items.filter((i) => i.from || i.at);
  const undated = items.filter((i) => !i.from && !i.at);

  return (
    <section className="pcard xp-card">
      <div className="sec-head">
        <h2>Experience</h2>
        <div className="pub-key">
          {present.map((k) => (
            <span className="pub-key-i" key={k} data-kind={k}>
              <i aria-hidden="true" />
              {k}
            </span>
          ))}
        </div>
      </div>

      {datable.length > 0 && <CareerSpans items={datable} limit={all ? 0 : XP_SHOWN} />}
      {datable.length > XP_SHOWN && !all && (
        <button type="button" className="btn btn-sm xp-more" onClick={() => setAll(true)}>
          Show {datable.length - XP_SHOWN} more
        </button>
      )}

      {/* A role with no years on it still belongs on the page, just not on the axis. */}
      {undated.length > 0 && (
        <ul className="xp-undated">
          {undated.map((it, i) => (
            <li key={i} data-kind={it.kind}>
              <i aria-hidden="true" />
              <b>{it.title}</b>
              {it.org && <span>{it.org}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The papers themselves, gathered under the year they came out. Each year opens and
 * closes on its own, with the latest open to begin with, so a long record is a short
 * list of years rather than a page of titles. The dot on each row is what the paper is.
 */
function PubList({ pubs }) {
  const mostCited = Math.max(1, ...pubs.map((p) => p.citations || 0));
  const years = [];
  for (const p of pubs) {
    const y = years[years.length - 1];
    if (y && y.year === p.year) y.items.push(p);
    else years.push({ year: p.year, items: [p] });
  }
  // The most recent year is open; the rest are a click away.
  const [open, setOpen] = useState(() => new Set(years.slice(0, 1).map((y) => y.year)));
  const kinds = [...new Set(pubs.map(pubKind))].sort((a, z) => PUB_KINDS.indexOf(a) - PUB_KINDS.indexOf(z));

  return (
    <div className="pubr">
      <div className="pub-key">
        {kinds.map((k) => (
          <span className="pub-key-i" key={k} data-kind={k}>
            <i aria-hidden="true" />
            {k}
          </span>
        ))}
      </div>

      {years.map((y) => {
        const isOpen = open.has(y.year);
        const cited = y.items.reduce((t, p) => t + (p.citations || 0), 0);
        return (
          <div className={"pub-yr" + (isOpen ? " is-open" : "")} key={y.year}>
            <button
              type="button"
              className="pub-yr-h"
              aria-expanded={isOpen}
              onClick={() =>
                setOpen((cur) => {
                  const next = new Set(cur);
                  next.has(y.year) ? next.delete(y.year) : next.add(y.year);
                  return next;
                })
              }
            >
              <Icon.chev />
              <b>{y.year}</b>
              {/* a dot per paper, coloured by kind: the year's shape before it is opened */}
              <span className="pub-yr-dots" aria-hidden="true">
                {y.items.map((p, i) => (
                  <i key={i} data-kind={pubKind(p)} />
                ))}
              </span>
              <span className="pub-rule" />
              <span className="pub-count">
                {plural(y.items.length, "paper", "papers")}
                {cited ? ` · ${cited} cited` : ""}
              </span>
            </button>

            {isOpen && (
              <ol>
                {y.items.map((p, i) => (
                  <li key={p.doi || i} data-kind={pubKind(p)}>
                    <span className="pub-dot" aria-hidden="true" />
                    <div className="pub-main">
                      {p.url ? (
                        <a href={p.url} target="_blank" rel="noopener">
                          {p.title}
                        </a>
                      ) : (
                        <strong>{p.title}</strong>
                      )}
                      <div className="pub-meta">
                        {p.authors ? <span>{p.authors}</span> : null}
                        {p.venue ? <span>{p.venue}</span> : null}
                      </div>
                    </div>
                    {typeof p.citations === "number" && (
                      <span className="pub-cites" title={plural(p.citations, "citation", "citations")}>
                        <b>{p.citations}</b>
                        {/* against the best-cited paper listed, so the column reads as a shape */}
                        <i style={{ "--w": `${Math.round((p.citations / mostCited) * 100)}%` }} />
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Public or private, as an eye you can click.
 *
 * Public means the page is listed to visitors who are not signed in, the way a public
 * group is. One word says which it is; the rest is in the tooltip, so the rail stays
 * quiet.
 */
function VisibilityEye({ r }) {
  const { backend, toast } = useUI();
  const [busy, setBusy] = useState(false);
  const on = r.visibility === "public";

  const flip = async () => {
    setBusy(true);
    try {
      // Everything else goes back unchanged: only visibility moves. The base is the
      // full own record, not the shaped copy the directory holds.
      await backend.saveProfile({ ...AUTH.researcher, visibility: on ? "private" : "public" }, AUTH.researcher.id);
      toast(on ? "Your profile is private — only signed-in researchers can see it." : "Your profile is public.");
    } catch (e) {
      toast(e.message || "That didn't save. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className={"pa pa-eye" + (on ? " is-on" : "")}
      onClick={flip}
      disabled={busy}
      aria-label={on ? "Profile is public. Make it private." : "Profile is private. Make it public."}
      title={on ? "Anyone can see this page. Click to make it private." : "Only signed-in researchers can see this page. Click to make it public."}
    >
      {on ? <Icon.eye /> : <Icon.eyeOff />}
      <span className="pa-word">{on ? "Public" : "Private"}</span>
    </button>
  );
}

/**
 * Where they'll be: talks, conferences and the rest, split at today. What's coming is
 * open and counted down to; what's been is folded away as a record, newest first.
 */
/** A clock that ticks once a minute, so a countdown on screen stays true without a reload. */
function useNow(on) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => {
      // Nothing to repaint while the tab is in the background.
      if (document.visibilityState === "visible") setNow(Date.now());
    }, 60000);
    const wake = () => setNow(Date.now());
    document.addEventListener("visibilitychange", wake);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [on]);
  return now;
}

const calmly = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Where they'll be: talks, conferences and the rest, split at today. What's coming is
 * open and counted down to; what's been is folded away as a record, newest first.
 */
const HORIZON = 120; // days out at which the proximity ring is empty
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function Schedule({ events, own }) {
  const all = (events || []).filter((e) => e && e.date).slice().sort((x, y) => x.date.localeCompare(y.date));
  const now = useNow(all.length > 0);
  const trackRef = useRef(null);
  const today = new Date(now).toISOString().slice(0, 10);
  const over = (e) => (e.endDate || e.date) < today;
  // The one to land on: the next thing coming, or the most recent if nothing is.
  const next = all.findIndex((e) => !over(e));
  const start = next === -1 ? all.length - 1 : next;
  const [sel, setSel] = useState(start);
  const picked = all[clamp(sel, 0, all.length - 1)];

  // Bring the chosen event into the middle of the rail, however it was chosen. If the
  // rail already had focus, focus follows the selection: that is the tablist pattern,
  // and without it the arrow keys keep acting on the stop you have left behind.
  // Keep the chosen stop in the middle of the rail — on selection, and again when the
  // window is resized narrower or wider, which would otherwise leave it off to one side.
  useEffect(() => {
    const centre = (smooth) => {
      const track = trackRef.current;
      const el = track?.querySelector(`[data-i="${sel}"]`);
      if (!el) return;
      // Scroll the rail itself rather than calling scrollIntoView, which would scroll
      // every ancestor including the page.
      track.scrollTo({
        left: el.offsetLeft - (track.clientWidth - el.offsetWidth) / 2,
        behavior: smooth && !calmly() ? "smooth" : "auto",
      });
      if (track.contains(document.activeElement) && document.activeElement !== el) el.focus({ preventScroll: true });
    };
    centre(true);
    // Width only: on a phone the address bar sliding away fires resize on nearly every
    // scroll, and re-centring on those would fight the reader for the page.
    let was = window.innerWidth;
    const settle = () => {
      if (window.innerWidth === was) return;
      was = window.innerWidth;
      centre(false);
    };
    window.addEventListener("resize", settle);
    return () => window.removeEventListener("resize", settle);
  }, [sel]);

  if (!all.length)
    return own ? (
      <section className="pcard">
        <h2>Schedule</h2>
        <p className="own-empty">
          Nothing in the diary yet. Add talks and conferences in <a href="#/profile/edit">Edit profile</a> and they'll appear here along a timeline.
        </p>
      </section>
    ) : null;

  const daysTo = (d) => Math.round((new Date(d + "T00:00:00Z") - new Date(today + "T00:00:00Z")) / 86400000);
  const when = (e) => {
    const n = daysTo(e.date);
    if (n > 1) return `in ${n} days`;
    if (n === 1) return "tomorrow";
    if (n === 0) {
      const h = Math.round((new Date(e.date + "T09:00:00Z") - now) / 3600000);
      return h > 0 ? `in ${plural(h, "hour", "hours")}` : "today";
    }
    return "on now";
  };
  const utc = (d) => new Date(d + "T00:00:00Z");
  const mon = (d) => utc(d).toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  const yr = (d) => utc(d).getUTCFullYear();
  /** Compact enough to sit on one line: "10–14 Dec 2026", "28 Nov – 2 Dec 2026", "10 Dec 2026". */
  const dates = (e) => {
    const a = utc(e.date);
    if (!e.endDate || e.endDate === e.date) return `${a.getUTCDate()} ${mon(e.date)} ${yr(e.date)}`;
    const b = utc(e.endDate);
    const sameYear = yr(e.date) === yr(e.endDate);
    if (sameYear && e.date.slice(0, 7) === e.endDate.slice(0, 7)) return `${a.getUTCDate()}–${b.getUTCDate()} ${mon(e.date)} ${yr(e.date)}`;
    return `${a.getUTCDate()} ${mon(e.date)}${sameYear ? "" : ` ${yr(e.date)}`} – ${b.getUTCDate()} ${mon(e.endDate)} ${yr(e.endDate)}`;
  };

  const step = (d) => setSel((v) => clamp(v + d, 0, all.length - 1));
  const onKey = (ev) => {
    const go = { ArrowRight: 1, ArrowLeft: -1, Home: -all.length, End: all.length }[ev.key];
    if (go === undefined) return;
    ev.preventDefault();
    step(go);
  };

  return (
    <section className="pcard">
      <div className="sec-head">
        <h2>Schedule</h2>
        <div className="sch-nav">
          <button type="button" className="sch-arrow" onClick={() => step(-1)} disabled={sel === 0} aria-label="Earlier">
            <Icon.chev />
          </button>
          <button type="button" className="sch-arrow next" onClick={() => step(1)} disabled={sel >= all.length - 1} aria-label="Later">
            <Icon.chev />
          </button>
        </div>
      </div>

      {/* The rail. Stops sit in date order; the one you pick is shown in full below. */}
      <div className="sch-wrap">
        <div className="sch-track" ref={trackRef} role="tablist" aria-label="Events in date order" aria-orientation="horizontal" onKeyDown={onKey}>
          {/* Written out here rather than as a nested component: a component declared
              inside this one is a new type on every render, so React would throw the
              stops away and rebuild them, losing focus mid-keypress. */}
          {all.map((e, i) => {
            const done = over(e);
            const left = daysTo(e.date);
            const onNow = !done && left <= 0;
            // The ring fills as the date nears, so the rail reads as a sense of timing.
            const near = done ? 0 : clamp(1 - left / HORIZON, 0, 1);
            return (
              <Fragment key={i}>
                {i === next && next > 0 && (
                  <span className="sch-today" aria-hidden="true">
                    <span className="sch-today-word">Today</span>
                    <span className="sch-today-tick" />
                    <span className="sch-today-dot" />
                  </span>
                )}
                <button
                  type="button"
                  role="tab"
                  data-i={i}
                  id={`sch-tab-${i}`}
                  aria-selected={i === sel}
                  aria-controls="sch-panel"
                  tabIndex={i === sel ? 0 : -1}
                  className={"sch-stop" + (done ? " is-done" : "") + (onNow ? " is-now" : "") + (i === sel ? " is-sel" : "")}
                  style={{ "--p": near.toFixed(3) }}
                  onClick={() => setSel(i)}
                >
                  <span className="sch-date">
                    <b>{utc(e.date).getUTCDate()}</b>
                    <span>{mon(e.date)}</span>
                  </span>
                  <span className="sch-node" aria-hidden="true" />
                  <span className="sch-label">
                    <span className="sch-type">{e.type}</span>
                    <span className="sch-name">{e.title}</span>
                  </span>
                </button>
              </Fragment>
            );
          })}
        </div>
      </div>

      {/* What you picked, in full. */}
      <div className="sch-panel" id="sch-panel" role="tabpanel" aria-labelledby={`sch-tab-${sel}`} tabIndex={-1}>
        <div className="sch-panel-top">
          <span className="ev-type">{picked.type}</span>
          {!over(picked) && <span className="ev-soon">{when(picked)}</span>}
          {over(picked) && <span className="sch-past-tag">Past</span>}
        </div>
        <h3>{picked.title}</h3>
        <div className="ev-meta">
          <span>{dates(picked)}</span>
          {picked.place && <span>{picked.place}</span>}
        </div>
        {picked.detail && <p className="sch-detail">{picked.detail}</p>}
        {picked.url && (
          <a className="link small" href={picked.url} target="_blank" rel="noreferrer noopener">
            Event page →
          </a>
        )}
      </div>
    </section>
  );
}

/**
 * The bio, set as a short piece of writing rather than a block of form data: the opening
 * is shown and the rest unfolds, so a long bio doesn't set the height of everything
 * beside it. The cut falls on a word boundary, and never mid-sentence by more than a
 * word, so the preview reads as a sentence rather than a truncation.
 */
const ABOUT_PREVIEW = 200; // characters shown before "Read more"

function About({ bio }) {
  const [open, setOpen] = useState(false);
  const text = String(bio || "").trim();
  const long = text.length > ABOUT_PREVIEW + 40; // not worth a toggle for a few more words
  const cut = long ? text.slice(0, text.lastIndexOf(" ", ABOUT_PREVIEW) + 1 || ABOUT_PREVIEW).trimEnd() : text;

  return (
    <section className="pcard about">
      <h2>About</h2>
      <blockquote className="about-text">{long && !open ? `${cut}…` : text}</blockquote>
      {long && (
        <button type="button" className="about-more" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? "Read less" : "Read more"}
          <Icon.chev />
        </button>
      )}
    </section>
  );
}


/**
 * The studies this researcher has run: the ones still open, then the ones that have
 * closed. A closed study stays readable — the applicants, the money and the timeline
 * are the record of what happened, and they do not stop mattering on the closing date.
 */
function MyStudies() {
  const me = AUTH.researcher;
  const mine = S.studies.filter((s) => s.researcherId === me?.id);
  const open = mine.filter(isOpen).sort((a, b) => String(a.closesAt || "9999").localeCompare(String(b.closesAt || "9999")));
  const past = mine.filter((s) => !isOpen(s)).sort((a, b) => String(b.closesAt || "").localeCompare(String(a.closesAt || "")));
  const [showPast, setShowPast] = useState(false);

  const Row = ({ s, closed }) => (
    <li className={closed ? "is-closed" : ""}>
      <span className="own-dot" aria-hidden="true" />
      <div className="own-main">
        <a href={`#/studies/${encodeURIComponent(s.id)}`}>{s.title}</a>
        <div className="own-meta">
          <span>{s.field}</span>
          <span>{s.format}</span>
          {s.closesAt && <span>{`${closed ? "closed" : "closes"} ${fmtDate(s.closesAt)}`}</span>}
          {typeof s.places === "number" && <span>{plural(s.places, "place", "places")}</span>}
        </div>
      </div>
      <a className="own-go" href={`#/studies/${encodeURIComponent(s.id)}`} aria-label={`${closed ? "View" : "Manage"} ${s.title}`}>
        {closed ? "View" : "Manage"}
      </a>
    </li>
  );

  return (
    <section className="pcard own-card">
      <div className="sec-head">
        <h2>
          Your studies {mine.length > 0 && <span className="own-n">{mine.length}</span>}
        </h2>
        <a className="own-add" href="#/studies">
          <Icon.lab /> Post a study
        </a>
      </div>

      {open.length > 0 ? (
        <ul className="own-list study-list">
          {open.map((s) => (
            <Row key={s.id} s={s} />
          ))}
        </ul>
      ) : (
        <p className="own-empty">
          {mine.length ? "Nothing open at the moment." : "You haven't posted a study yet. Studies are posted and managed on the Studies page."}
        </p>
      )}

      {past.length > 0 && (
        <>
          <button type="button" className="sec-toggle past-toggle" aria-expanded={showPast} onClick={() => setShowPast(!showPast)}>
            <span>
              <Icon.clock /> {plural(past.length, "past study", "past studies")}
            </span>
            <span className={"chev" + (showPast ? " up" : "")} aria-hidden="true">
              ▾
            </span>
          </button>
          {showPast && (
            <ul className="own-list study-list past">
              {past.map((s) => (
                <Row key={s.id} s={s} closed />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/** The groups you lead or belong to, with the actions that go with them. */
function MyGroups() {
  const me = AUTH.researcher;
  const gs = groupsOf(me?.id);
  return (
    <section className="pcard own-card">
      <div className="sec-head">
        <h2>
          Your research groups {gs.length > 0 && <span className="own-n">{gs.length}</span>}
        </h2>
        <a className="own-add" href="#/groups/new">
          <Icon.people /> Create a group
        </a>
      </div>
      {gs.length ? (
        <ul className="own-list">
          {gs.map((g) => {
            const myRole = g.members?.find((m) => m.researcherId === me.id)?.role || "Member";
            const lead = /lead/i.test(myRole);
            return (
              <li key={g.id} className={lead ? "" : "is-closed"}>
                <span className="own-dot" aria-hidden="true" />
                <div className="own-main">
                  <a href={groupHref(g)}>{g.name}</a>
                  <div className="own-meta">
                    <span>{myRole}</span>
                    <span>{plural((g.members || []).length, "member", "members")}</span>
                    {g.institution && <span>{g.institution}</span>}
                  </div>
                </div>
                <a className="own-go" href={groupHref(g)} aria-label={`View ${g.name}`}>
                  View
                </a>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="own-empty">
          You're not in any groups yet. Create one, or ask a group lead to add you with @{me?.handle}.
        </p>
      )}
    </section>
  );
}

/* ================= the page ================= */

export function ResearcherPage({ id, own: ownPage = false, onVerify, onScholar }) {
  const r = researcherByRef(id);
  const { toast, backend } = useUI();
  // Before the gates below: a hook cannot sit behind a return.
  const photo = usePhoto(r, backend);
  // A profile set to public is readable by anyone, exactly as a public group is. A
  // private one needs a researcher account, so visitors see the gate instead.
  if (r && r.visibility !== "public" && role() !== "researcher" && AUTH.researcher?.id !== r.id)
    return <ResearcherGate title="Researchers" />;
  if (!r && role() !== "researcher") return <ResearcherGate title="Researchers" />;
  if (!r)
    return (
      <div className="wrap">
        <a className="back" href="#/researchers">
          ← Back to researchers
        </a>
        <div className="empty" style={{ marginTop: 16 }}>
          <div>That researcher isn't listed any more.</div>
          <a className="btn" href="#/researchers">
            See all researchers
          </a>
        </div>
      </div>
    );

  const own = AUTH.researcher?.id === r.id;
  const pubs = [...(r.publications || [])].sort((a, b) => b.year - a.year);
  const gs = groupsOf(r.id);
  const theirStudies = S.studies.filter((s) => s.researcherId === r.id);
  // Only supervision both people agree on. A request waiting for an answer is not a fact
  // about either of them yet, so it shows on neither page.
  const supervising = (r.supervising || [])
    .filter(supervisionAgreed)
    .map((s) => ({ ...s, r: byId("researchers", s.researcherId) }))
    .filter((s) => s.r);
  // The other side of the same relationship: who lists this person as their student.
  const supervisors = S.researchers.filter((o) =>
    (o.supervising || []).some((s) => s.researcherId === r.id && supervisionAgreed(s))
  );
  const highlights = [...(r.highlights || [])].sort((a, b) => (b.year || 0) - (a.year || 0));
  const academic = r.academicRoles || [];
  const research = r.researchRoles || [];
  const memberships = r.memberships || [];
  // Stored as paths; a profile written before that holds plain strings, which read as
  // one-step paths.
  const interests = (r.interests || []).map((x) => (Array.isArray(x) ? x : [x])).filter((x) => x.length);

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(r.publicId);
      toast("Researcher ID copied.");
    } catch (e) {
      toast(r.publicId);
    }
  };

  return (
    <div className="wrap">
      {/* What is actually holding the profile back, said once, where it is noticed. A
          profile set to public that nobody can find looks broken; the reason it is not
          listed is a step the person still has to take, so it says which. */}
      {own && !r.verified && (
        <div className="notlisted">
          <div>
            <strong>Your profile isn't listed yet.</strong>
            <p>
              Verifying an institution email is what puts a researcher on the{" "}
              <a href="#/researchers">Researchers</a> page and into the leaderboard, and it's needed before you can post a study
              {r.visibility === "public" ? " — being set to public isn't enough on its own." : "."}
            </p>
          </div>
          <button type="button" className="btn btn-solid" onClick={onVerify}>
            Verify institution email
          </button>
        </div>
      )}
      {own && r.verified && !r.idVerified && (
        <div className="notlisted quiet">
          <div>
            <strong>You're listed, and one step from posting studies.</strong>
            <p>An identity check is the last thing needed before you can post one. Your profile is already on the Researchers page.</p>
          </div>
          <a className="btn" href="#/profile/edit">
            Start the check
          </a>
        </div>
      )}
      <div className={"ppt-row" + (own ? "" : " solo")}>
        {/* The identity, laid out like the data page of a passport: a ruled header, the
            portrait, labelled fields, then the document number along the bottom. */}
        <section className="ppt" aria-label={`${r.name}, researcher record`}>
          {/* A div, not a <header>: the site's own header palette is scoped to that tag. */}
          <div className="ppt-head">
            <span className="ppt-doc">
              <HlgBadge size={13} />
              <span className="ppt-org">HumAIn Labs ·</span> Researcher record
            </span>
            {own && (
              <div className="ppt-acts">
                <VisibilityEye r={r} />
                <a className="pa" href="#/profile/edit" title="Edit profile" aria-label="Edit profile">
                  <Icon.pencil />
                </a>
              </div>
            )}
          </div>

          <div className="ppt-top">
            <div className="ppt-photo">
              <Avatar name={r.name} size={96} src={photo} />
              <Stem discipline={r.discipline} />
              {/* Last, so the portrait stays the column's first child and keeps its frame. */}
              <CardPattern className="ppt-pattern" />
            </div>
            <div className="ppt-fields">
              <h1>{r.name}</h1>
              <dl>
                <div>
                  <dt>
                    <Icon.post /> Position
                  </dt>
                  <dd>{r.position || "\u2014"}</dd>
                </div>
                <div>
                  <dt>
                    <Icon.inst /> Institution
                  </dt>
                  <dd>
                    {r.institution}
                    {r.department ? `, ${r.department}` : ""}
                  </dd>
                </div>
                <div>
                  <dt>
                    <Icon.globe /> Country
                  </dt>
                  <dd className="ppt-country">
                    <Flag country={r.country} /> {r.country}
                  </dd>
                </div>
                <div>
                  <dt>
                    <Icon.book /> Specialised field
                  </dt>
                  <dd>{r.field}</dd>
                </div>
              </dl>
              <div className="ppt-stamps">
                <VerificationLevel r={r} />
                {own && !r.verified && (
                  <button type="button" className="link small" onClick={onVerify}>
                    Verify your institution email
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* What the record amounts to, in one line: what they run and when they joined. */}
          <div className="ppt-facts">
            <span>
              <Icon.people /> {plural(groupCountOf(r), "research group", "research groups")}
            </span>
            <span>
              <Icon.lab /> {plural(theirStudies.length, "study", "studies")}
            </span>
            {r.createdAt && (
              <span>
                <Icon.clock /> Registered {fmtDate(r.createdAt)}
              </span>
            )}
          </div>

          <div className="ppt-foot">
            <div className="ppt-id">
              <code>{r.publicId || "\u2014"}</code>
              <span className="ppt-handle">@{r.handle}</span>
              {r.publicId && (
                <button className="link small" onClick={copyId}>
                  Copy
                </button>
              )}
            </div>
            <div className="ppt-social">
              {r.linkedin && (
                <a href={r.linkedin} target="_blank" rel="noopener" title="LinkedIn" aria-label="LinkedIn">
                  <Icon.linkedin />
                </a>
              )}
              {r.scholar && (
                <a href={r.scholar} target="_blank" rel="noopener" title="Google Scholar" aria-label="Google Scholar">
                  <Icon.scholar />
                </a>
              )}
              {!own && r.email && (
                <a
                  href={`mailto:${r.email}?subject=${encodeURIComponent("Collaboration via HumAIn Labs")}`}
                  title={`Email ${r.name}`}
                  aria-label={`Email ${r.name}`}
                >
                  <Icon.mail />
                </a>
              )}
              {!r.linkedin && !r.scholar && !(!own && r.email) && <span className="small soft">No links added</span>}
            </div>
          </div>
        </section>

        {/* What you run, beside the record rather than under it. */}
        {own && (
          <div className="own-band">
            <MyStudies />
            <MyGroups />
          </div>
        )}
      </div>

      {/* ---- what they work on: the words on the left, the map of it on the right ---- */}
      <div className={"pduo" + (interests.length ? "" : " one")}>
        <About bio={r.bio} />

        {interests.length > 0 && (
          <section className="pcard">
            <h2>Research interests</h2>
            <InterestGraph interests={interests} root={r.discipline} />
          </section>
        )}
      </div>

      <Schedule events={r.schedule} own={own} />

      <Standing r={r} />

      {/* ---- the published record ---- */}
      <section className="pcard pubs-card">
        <div className="sec-head">
          <h2>Publications</h2>
          <div className="pubs-head-r">
            {pubs.length > 0 && <span className="stand-year">{plural(pubs.length, "listed", "listed")}</span>}
            {own && (
              <a className="link small" href="#/profile/edit">
                Add by DOI
              </a>
            )}
          </div>
        </div>

        {r.metrics ? (
          <div className="st-tile pubs-stats">
            <PubFigures m={r.metrics} />
            {own && (
              <button className="btn btn-sm" onClick={onScholar}>
                Refresh figures
              </button>
            )}
          </div>
        ) : own ? (
          <div className="st-tile pubs-stats">
            <p className="small soft" style={{ margin: 0 }}>List a publication by DOI and your citations, h-index and i10 are worked out from it.</p>
            <button className="btn btn-sm" onClick={onScholar}>
              Add via ORCID
            </button>
          </div>
        ) : null}

        {!pubs.length ? (
          <p className="soft small" style={{ marginTop: 12 }}>No publications listed yet.</p>
        ) : (
          <PubList pubs={pubs} />
        )}
      </section>

      {/* ---- roles and memberships, on one axis rather than in four lists ---- */}
      {(academic.length > 0 || research.length > 0 || memberships.length > 0 || highlights.length > 0) && (
        <Experience academic={academic} research={research} memberships={memberships} highlights={highlights} />
      )}

      {/* ---- the people around them ---- */}
      {(supervising.length > 0 || supervisors.length > 0 || (!own && gs.length > 0)) && (
        <section className="pcard">
          <h2>People and groups</h2>
          <div className="pcols">
            {supervising.length > 0 && (
              <div>
                <h3 className="sub" style={{ marginTop: 0 }}>Supervising</h3>
                <ul className="role-list">
                  {supervising.map((s) => (
                    <li key={s.researcherId}>
                      <a href={researcherHref(s.r)}>{s.r.name}</a>
                      <div className="small soft">{s.role}</div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {supervisors.length > 0 && (
              <div>
                <h3 className="sub" style={{ marginTop: 0 }}>Supervised by</h3>
                <ul className="role-list">
                  {supervisors.map((o) => (
                    <li key={o.id}>
                      <a href={researcherHref(o)}>{o.name}</a>
                      <div className="small soft">{(o.supervising.find((s) => s.researcherId === r.id) || {}).role}</div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {!own && gs.length > 0 && (
              <div>
                <h3 className="sub" style={{ marginTop: 0 }}>Research groups</h3>
                <ul className="role-list">
                  {gs.map((g) => (
                    <li key={g.id}>
                      <a href={groupHref(g)}>{g.name}</a>
                      <div className="small soft">{g.institution}</div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

/* ================= leaderboard ================= */

/** "2026-10" -> "October". Used for the line saying when the board was last marked. */
const fmtMonth = (ym) => {
  const [y, m] = String(ym || "").split("-").map(Number);
  if (!y || !m) return "last month";
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(undefined, { month: "long", year: "numeric" });
};

/** How far someone has moved since the monthly baseline. */
function Move({ m }) {
  if (!m) return null;
  if (m.kind === "same") return <span className="mv mv-same" title="No change since last month">–</span>;
  if (m.kind === "new")
    return (
      <span className="mv mv-new" title="New to the board this month">
        NEW
      </span>
    );
  const up = m.kind === "up";
  return (
    <span className={"mv " + (up ? "mv-up" : "mv-down")} title={`${up ? "Up" : "Down"} ${m.by} since last month`}>
      <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true">
        <path d={up ? "M5 1 L9 8 L1 8 Z" : "M5 9 L1 2 L9 2 Z"} fill="currentColor" />
      </svg>
      {m.by}
    </span>
  );
}

/** Who scored highest in a given year. Opens from the Researchers page. */
export function Leaderboard() {
  const now = thisYear();
  const [year, setYear] = useState(now);
  const [disc, setDisc] = useState("");
  // Anyone can read the leaderboard, and it ranks every verified researcher whether or
  // not their profile is listed publicly — a ranking that quietly left people out would
  // flatter whoever happened to be listed. A visitor is served `ranked`, which carries
  // each private researcher's totals and nothing else; their row is not a link, because
  // there is no page for a visitor to open.
  const guest = role() !== "researcher";
  const everyone = guest && S.ranked.length ? S.ranked : S.researchers;
  // Ranking within a discipline means ranking against that discipline only, so the
  // percentile is read against the people filtered in, not against everyone.
  const field = disc ? everyone.filter((r) => r.discipline === disc) : everyone;
  const rows = leaderboard(field, year, 25);
  const mine = AUTH.researcher ? standings(field, year).get(AUTH.researcher.id) : null;

  // Movement since the monthly baseline. Last month's points are ranked over the same
  // people who are on screen now, so the arrows stay right when a discipline is chosen.
  // Only the current year has a baseline; earlier years are settled and show none.
  const base = year === now ? S.baseline : null;
  const lastRank = useMemo(() => {
    if (!base) return null;
    const scored = field
      .filter((r) => (base.points[r.id] || 0) > 0)
      .map((r) => ({ id: r.id, points: base.points[r.id] || 0 }))
      .sort((a, b) => b.points - a.points);
    const out = new Map();
    scored.forEach((x, i) => {
      const tie = scored.findIndex((y) => y.points === x.points);
      out.set(x.id, tie + 1);
    });
    return out;
  }, [base, field, year]);
  const moveOf = (id, rank) => {
    if (!lastRank) return null;
    const was = lastRank.get(id);
    // Someone with no points last month is new to the board, not "up".
    if (!was) return { kind: "new" };
    const d = was - rank;
    return d === 0 ? { kind: "same" } : { kind: d > 0 ? "up" : "down", by: Math.abs(d) };
  };
  // A signed-in researcher can open any profile; a visitor can open only the public ones.
  const canOpen = (r) => !guest || r.visibility === "public";

  return (
    <div className="wrap">
      <a className="back" href="#/researchers">
        ← Back to researchers
      </a>
      <div className="intro" style={{ marginTop: 12 }}>
        <div>
          <h1>Leaderboard</h1>
          <p className="soft">
            Every verified researcher, ranked on the year's work.
            {disc ? ` Showing ${disc} only.` : ""}
            {guest ? " Private profiles are listed without a link." : ""}
          </p>
        </div>
        <div className="lb-filters">
          <label className="lb-year">
            <span className="small soft">Discipline</span>
            <select value={disc} onChange={(e) => setDisc(e.target.value)}>
              <option value="">All disciplines</option>
              {DISCIPLINES.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <label className="lb-year">
            <span className="small soft">Year</span>
            <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {Array.from({ length: YEARS_SHOWN }, (_, i) => now - i).map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="score-key">
        <div className="sk-items">
          <span className="sk">
            <b>+{PUBLICATION_POINTS}</b> each publication
          </span>
          <span className="sk">
            <b>+{FIRST_AUTHOR_BONUS}</b> if you're first author
          </span>
          <span className="sk">
            <b>+{ENDORSEMENT_POINTS}</b> each peer endorsement
          </span>
        </div>
        <p className="small soft sk-note">
          Publications count in the year they were published; endorsements in the year they were given.{" "}
          {base
            ? `Arrows show movement since ${fmtMonth(base.since)}, when the board was last marked.`
            : "Movement arrows appear once there's a previous month to compare with."}
        </p>
      </div>

      {mine && mine.points > 0 && (
        <div className="lb-you small">
          You are {ordinal(mine.rank)} for {year} on {mine.points} points — the {ordinal(mine.percentile)} percentile.
        </div>
      )}

      {!rows.length ? (
        <div className="empty">
          <div>Nothing recorded for {year}{disc ? ` in ${disc}` : ""} yet.</div>
        </div>
      ) : (
        <div className="table-wrap">
        <table className="rank-table lb">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Researcher</th>
              <th scope="col">Publications</th>
              <th scope="col">Endorsements</th>
              <th scope="col">Points</th>
              <th scope="col">Percentile</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <tr
                key={x.researcher.id}
                className={(AUTH.researcher?.id === x.researcher.id ? "me" : "") + (canOpen(x.researcher) ? "" : " no-link")}
                onClick={() => canOpen(x.researcher) && navigate(researcherHref(x.researcher))}
              >
                <th scope="row">
                  <span className="lb-rank">
                    {x.rank}
                    <Move m={moveOf(x.researcher.id, x.rank)} />
                  </span>
                </th>
                <td>
                  <span className="lb-who">
                    <Flag country={x.researcher.country} size={14} />
                    {canOpen(x.researcher) ? (
                      <a href={researcherHref(x.researcher)} onClick={(e) => e.stopPropagation()}>
                        {x.researcher.name}
                      </a>
                    ) : (
                      <span className="priv-name" title="This researcher keeps their profile private.">
                        {x.researcher.name}
                        <Icon.lock />
                      </span>
                    )}
                  </span>
                  <div className="small soft lb-where">{x.researcher.institution}</div>
                </td>
                <td>
                  {x.publications}
                  {x.firstAuthor ? <span className="soft small"> ({x.firstAuthor} first)</span> : null}
                </td>
                <td>{x.endorsements}</td>
                <td>
                  <b>{x.points}</b>
                </td>
                <td>{ordinal(x.percentile)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </div>
  );
}
