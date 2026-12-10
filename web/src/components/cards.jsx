// Cards and the search/filter toolbar shared by the three directory pages.
import { Avatar, Cover, DeadlinePill, Flag, Icon, TrendChips, VerificationLevel, VerifiedBadge, UnverifiedBadge } from "./ui.jsx";
import { gbp } from "../lib/money.js";
import { AUTH, S, applied, byId, groupsOf, memberResearchers, role, studyGroupName, studyVerified } from "../lib/store.js";
import { fmtDate, plural, trendFor, uniq } from "../lib/util.js";
import { navigate } from "../lib/ui.jsx";
import { CardPattern } from "./guilloche.jsx";
import { coverSrc } from "../lib/covers.js";
import { useState } from "react";
import { useUI } from "../lib/ui.jsx";
import { usePhoto } from "../lib/photos.js";

export const studyTrend = (s) => s.trend || trendFor(s, S.applications);
export const groupHref = (g) => `#/groups/${encodeURIComponent(g.publicId || g.id)}`;
export const researcherHref = (r) => `#/researchers/${encodeURIComponent(r.publicId || r.id)}`;
export function lookingFor(g) {
  const k = uniq((g.openings || []).map((o) => o.type));
  if (S.studies.some((s) => s.groupId === g.id)) k.push("Study participants");
  return k;
}

/** The button at the bottom of a study card: apply, your own study, or a note for researchers. */
export function StudyAction({ study, full = true, onApply, solid = false }) {
  const own = AUTH.researcher && study.researcherId === AUTH.researcher.id;
  if (own)
    return (
      <a className={"btn btn-blue" + (full ? " btn-full" : "")} href={`#/studies/${encodeURIComponent(study.id)}`}>
        Manage this study
      </a>
    );
  if (role() === "researcher") return <span className="small soft">Participants apply from their own accounts.</span>;
  if (applied(study.id))
    return (
      <button className={"btn" + (full ? " btn-full" : "")} disabled>
        You've applied
      </button>
    );
  return (
    <button className={`btn ${solid ? "btn-solid" : "btn-blue"}${full ? " btn-full" : ""}`} onClick={() => onApply(study)}>
      Apply to take part
    </button>
  );
}

// Study timeline: four milestones, each selectable to show its dates.
const TL_STEPS = [
  { label: "Eligibility", from: "eligibilityStart", to: "eligibilityEnd", c: "var(--blue)", tint: "var(--blue-tint)" },
  { label: "Experiment", from: "experimentStart", to: "experimentEnd", c: "var(--t1f)", tint: "var(--t1b)" },
  { label: "Validation", to: "validationEnd", c: "var(--green)", tint: "var(--green-tint)" },
  { label: "End date", to: "endDate", c: "var(--amber)", tint: "var(--amber-tint)" },
];
const fmtTL = (d) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "Not set");

export function StudyTimeline({ study: s }) {
  const [active, setActive] = useState(0);
  if (!TL_STEPS.some((st) => s[st.to])) return <p className="small soft tl-empty">Dates not set yet</p>;
  const st = TL_STEPS[active];
  const range = st.from ? `${fmtTL(s[st.from])} to ${fmtTL(s[st.to])}` : fmtTL(s[st.to]);
  return (
    <div className="tl">
      <ol className="tl-track">
        {TL_STEPS.map((x, i) => (
          <li key={x.label}>
            <button
              type="button"
              className="tl-dot"
              aria-pressed={i === active}
              style={{ "--c": x.c, "--tint": x.tint }}
              onClick={() => setActive(i)}
            >
              <span className="tl-mark" aria-hidden="true">{i + 1}</span>
              <span className="tl-label">{x.label}</span>
            </button>
          </li>
        ))}
      </ol>
      <p className="tl-detail small"><strong>{st.label}:</strong> {range}</p>
    </div>
  );
}

// A participant's progress through a study. Tap a stage to see when it was reached.
export const APP_STAGES = ["Applied", "Eligibility confirmed", "Experiment", "Validation", "Completed"];
export function ApplicationStages({ app: a }) {
  const [picked, setPicked] = useState(null);
  const current = Number.isInteger(a.stage) ? a.stage : 0;
  const out = a.status === "withdrawn";
  const i = picked ?? current;
  let detail;
  if (i === current && out) detail = `${a.withdrawReason === "eligibility" ? "not eligible" : "withdrew"}, on ${fmtDate(a.withdrawnAt)}`;
  else if (i > current) detail = "not reached yet";
  else detail = i === 0 ? fmtDate(a.date) : a.stageDates?.[i] ? fmtDate(a.stageDates[i]) : "reached";
  return (
    <div className="tl" aria-label="Your progress through this study">
      <ol className="tl-track five">
        {APP_STAGES.map((label, j) => {
          const state = j < current ? "done" : j === current ? (out ? "out" : "now") : "todo";
          const c = { done: "var(--green)", now: "var(--blue)", out: "var(--amber)", todo: "var(--ink-soft)" }[state];
          return (
            <li key={label}>
              <button type="button" className="tl-dot" aria-pressed={i === j} style={{ "--c": c }} onClick={() => setPicked(j)}>
                <span className="tl-mark" aria-hidden="true">{state === "done" ? "✓" : state === "out" ? "✕" : j + 1}</span>
                <span className="tl-label">{label}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="tl-detail small"><strong>{APP_STAGES[i]}:</strong> {detail}</p>
    </div>
  );
}

export function StudyCard({ study: s, onApply }) {
  const v = studyVerified(s);
  const gName = studyGroupName(s);
  const group = s.groupId ? byId("groups", s.groupId) : null;
  const own = AUTH.researcher && s.researcherId === AUTH.researcher.id;
  return (
    <article className="card">
      <div className="cover">
        {/* A picture if the researcher chose one, and the generated pattern if not, so a
            study posted before the picker existed still looks like the others. */}
        {coverSrc(s.cover) ? <img className="cover-pic" src={coverSrc(s.cover)} alt="" loading="lazy" /> : <Cover seed={s.id} label={s.field} />}
        <span className="chip">{s.field}</span>
      </div>
      <div className="body">
        <h3>{own ? <a href={`#/studies/${encodeURIComponent(s.id)}`}>{s.title}</a> : s.title}</h3>
        <div className="small soft">
          {s.researcherName}, {s.institution}
        </div>
        <div className="badges">
          <DeadlinePill study={s} />
          <VerifiedBadge v={v} withDomain={false} />
          <TrendChips t={studyTrend(s)} />
        </div>
        {gName &&
          (role() === "researcher" && group ? (
            <a className="small" href={groupHref(group)}>
              {gName}
            </a>
          ) : (
            <span className="small soft">{gName}</span>
          ))}
        <div className="small soft card-loc">
          <Flag country={s.country} /> {s.country}
        </div>
        <dl className="facts">
          {s.format && (
            <>
              <dt>Format</dt>
              <dd>{s.format}</dd>
            </>
          )}
          {s.duration && (
            <>
              <dt>Time</dt>
              <dd>{s.duration}</dd>
            </>
          )}
          {/* What they are paid, from the figure the study is actually charged — not a
              sentence somebody typed that could say something else. */}
          {s.rewardEach > 0 && (
            <>
              <dt>Reward</dt>
              <dd>{gbp(s.rewardEach)}</dd>
            </>
          )}
        </dl>
        <p className="small grow" style={{ marginTop: 6 }}>
          {s.description}
        </p>
        {s.criteria && <div className="elig">Who can take part: {s.criteria}</div>}
        <StudyTimeline study={s} />
        <div className="foot">
          <StudyAction study={s} onApply={onApply} />
        </div>
      </div>
    </article>
  );
}

export function ResearcherCard({ researcher: r }) {
  const { backend } = useUI();
  const photo = usePhoto(r, backend);
  const gs = groupsOf(r.id);
  const go = () => navigate(researcherHref(r));
  return (
    <article
      className="card click"
      role="link"
      tabIndex={0}
      aria-label={r.name}
      // Anything already clickable inside the card keeps its own behaviour.
      onClick={(e) => !e.target.closest("a,button") && go()}
      onKeyDown={(e) => e.key === "Enter" && !e.target.closest("a,button") && go()}
    >
      <div className="body">
        {/* The record page's watermark, scaled to the card and centred on the portrait,
            so a card and a profile are plainly the same kind of thing. */}
        <CardPattern className="rc-pattern" />

        {/* The same shape as the record page: the portrait, then the labelled facts,
            then one way in. The bio lives on the profile. */}
        <div className="rc-head">
          <div className="rc-photo">
            <Avatar name={r.name} size={52} src={photo} />
          </div>
          <div className="rc-who">
            <h3>
              <a className="plain" href={researcherHref(r)}>
                {r.name}
              </a>
            </h3>
            <ContactReveal handle={r.handle} />
            <div className="rc-level">
              <VerificationLevel r={r} />
            </div>
          </div>
        </div>

        <dl className="rc-facts">
          {r.position && (
            <div>
              <dt>
                <Icon.post /> Position
              </dt>
              <dd>{r.position}</dd>
            </div>
          )}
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

        <div className="grow" />
        {gs.map((g) => (
          <a key={g.id} className="small" href={groupHref(g)}>
            Member of {g.name}
          </a>
        ))}
        {/* One way in. Contacting them, and their links, belong on the record itself. */}
        <div className="foot">
          <a className="btn btn-blue rc-open" href={researcherHref(r)}>
            View full profile <Icon.chev />
          </a>
        </div>
      </div>
    </article>
  );
}

export function GroupCard({ group: g }) {
  const wants = lookingFor(g);
  const mem = memberResearchers(g);
  const pubs = (g.publications || []).length;
  const go = () => navigate(groupHref(g));
  return (
    <article
      className="card click"
      role="link"
      tabIndex={0}
      aria-label={g.name}
      onClick={(e) => !e.target.closest("a,button") && go()}
      onKeyDown={(e) => e.key === "Enter" && go()}
    >
      <div className="cover">
        <Cover seed={g.id} label={g.field} />
        <span className="chip">{g.field}</span>
      </div>
      <div className="body">
        <h3>{g.name}</h3>
        <div className="small soft">{g.institution}</div>
        <div className="small soft" style={{ display: "flex", gap: 5, alignItems: "center" }}>
          <Flag country={g.country} /> {g.country}
        </div>
        <p className="small grow" style={{ marginTop: 6 }}>
          {g.summary}
        </p>
        <div className="badges" style={{ marginTop: 8 }}>
          {wants.length ? (
            wants.map((w) => (
              <span key={w} className="badge">
                Looking for: {w}
              </span>
            ))
          ) : (
            <span className="small soft">Not recruiting right now</span>
          )}
        </div>
        <div className="foot">
          <div className="avs">
            {mem.slice(0, 4).map((m) => (
              <Avatar key={m.researcherId} name={m.r.name} size={28} />
            ))}
          </div>
          <span className="small soft">
            {plural(g.members ? mem.length : g.memberCount || 0, "member", "members")}, {plural(pubs, "publication", "publications")}
          </span>
        </div>
      </div>
    </article>
  );
}

/** Search box, dropdown filters and the result count shared by the directory pages. */
export function Toolbar({ page, filters, setFilters, defs, hint, toggle, count, total, noun, children }) {
  const isFiltered = Object.entries(filters).some(([k, v]) => k !== "sort" && v);
  const set = (k, v) => setFilters({ ...filters, [k]: v });
  const clear = () => {
    const next = { ...filters };
    Object.keys(next).forEach((k) => {
      if (k !== "sort") next[k] = typeof next[k] === "boolean" ? false : "";
    });
    setFilters(next);
  };
  const [one, many] = noun;
  return (
    <>
      <div className="toolbar" data-page={page}>
        <label className="search">
          <Icon.search />
          <input type="search" value={filters.q} onChange={(e) => set("q", e.target.value)} placeholder={hint} aria-label="Search" data-f="q" />
        </label>
        {defs.map(([key, allLabel, options]) => {
          const v = filters[key];
          const opts = !v || options.includes(v) ? options : [...options, v];
          return (
            <select key={key} data-f={key} aria-label={allLabel} value={v} onChange={(e) => set(key, e.target.value)}>
              <option value="">{allLabel}</option>
              {opts.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          );
        })}
        {toggle && (
          <label className="toggle">
            <input type="checkbox" data-f={toggle.key} checked={!!filters[toggle.key]} onChange={(e) => set(toggle.key, e.target.checked)} /> {toggle.label}
          </label>
        )}
      </div>
      <div className="meta-row">
        <span id="count">{isFiltered ? `Showing ${count} of ${plural(total, one, many)}` : plural(total, one, many)}</span>
        {isFiltered && (
          <button className="link small" onClick={clear}>
            Clear search and filters
          </button>
        )}
      </div>
      <div id="results">
        {count ? (
          <div className="grid">{children}</div>
        ) : isFiltered ? (
          <div className="empty">
            <div>Nothing matches that search. Try fewer filters or a different word.</div>
            <button className="btn" onClick={clear}>
              Clear search and filters
            </button>
          </div>
        ) : (
          <div className="empty">
            <div>No {many} listed yet.</div>
          </div>
        )}
      </div>
    </>
  );
}

// The handle stays blurred until the person chooses to show it. Email addresses are not shown on the directory.
export function ContactReveal({ handle }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="handle contact-line">
      <span className={"blur-text" + (shown ? " shown" : "")}>@{handle}</span>
      <button type="button" className="link small" onClick={() => setShown((x) => !x)} aria-pressed={shown}>
        {shown ? "Hide" : "Show"}
      </button>
    </div>
  );
}

/**
 * Switching a directory page between everything and your own.
 *
 * Both the studies and the groups page are built for finding other people's work, and
 * that is the right default — but a researcher's own things were living on a separate
 * profile page, which meant leaving the page you were already on to see them. This puts
 * them a click away without changing what the page is.
 *
 * Only shown when there is something of your own to see, so it never appears as an
 * empty second tab, and it sits above the filters rather than among them: it chooses
 * which set you are looking at, where the filters narrow the set you chose.
 */
export function ScopeTabs({ scope, setScope, mineCount, labels }) {
  if (!mineCount) return null;
  const tab = (key, label, count) => (
    <button
      type="button"
      className={"scope-tab" + (scope === key ? " on" : "")}
      aria-pressed={scope === key}
      onClick={() => setScope(key)}
    >
      {label}
      {count != null && <span className="scope-n">{count}</span>}
    </button>
  );
  return (
    <div className="scope" role="group" aria-label="Which to show">
      {tab("all", labels[0])}
      {tab("mine", labels[1], mineCount)}
    </div>
  );
}

/**
 * Your own things on a directory page: what is live now, and what has finished.
 *
 * Finished work is kept out of the way behind a toggle rather than mixed in, because
 * the reason to come here is almost always something running — but it has to be
 * reachable, which is the thing that was missing once these moved off the profile.
 */
export function MineSection({ open, past, pastLabel, renderCard, empty, emptyAction }) {
  const [showPast, setShowPast] = useState(false);
  return (
    <div id="results">
      {open.length ? (
        <div className="grid">{open.map(renderCard)}</div>
      ) : (
        <div className="empty">
          <div>{empty}</div>
          {emptyAction}
        </div>
      )}
      {past.length > 0 && (
        <div className="mine-past">
          <button type="button" className="sec-toggle past-toggle" aria-expanded={showPast} onClick={() => setShowPast(!showPast)}>
            <span>
              <Icon.clock /> {plural(past.length, pastLabel[0], pastLabel[1])}
            </span>
            <span className={"chev" + (showPast ? " up" : "")} aria-hidden="true">
              ▾
            </span>
          </button>
          {showPast && <div className="grid is-past">{past.map(renderCard)}</div>}
        </div>
      )}
    </div>
  );
}
