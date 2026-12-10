// Home, Studies, Reach, Your applications, About and the sign-in / register page.
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { StepArt } from "../components/stepart.jsx";
import { HeroArt } from "../components/heroart.jsx";
import { Cover, DeadlinePill, Flag, Icon, Spark, TrendChips, VerifiedBadge } from "../components/ui.jsx";
import { Globe } from "../components/globe.jsx";
import { MineSection, ScopeTabs, StudyAction, StudyCard, Toolbar, studyTrend, ApplicationStages } from "../components/cards.jsx";
import { AUTH, S, byId, role, setIntent, studyGroupName, studyVerified } from "../lib/store.js";
import { MIN_PASSWORD } from "../lib/password.js";
import { ChangePassword, CloseAccount } from "../components/account.jsx";
import { countryInfo, fmtDate, isOpen, matches, plural, today, uniq } from "../lib/util.js";
import { HlgBadge } from "../components/hlg.jsx";
import { Field, Form, SubmitButton, navigate, reducedMotion, replaceRoute, useRoute, useUI } from "../lib/ui.jsx";
import { SITE } from "../lib/site.js";
import { FEE_PERCENT, gbp } from "../lib/money.js";
import { coverSrc } from "../lib/covers.js";
import founderPhoto from "../data/founder.jpg";
import crossrefLogo from "../data/partners/crossref.webp";
import stripeLogo from "../data/partners/stripe.webp";
import rorLogo from "../data/partners/ror.webp";
import azureLogo from "../data/partners/azure.webp";

// Participants only ever see open studies from verified researchers.
export const isVisible = (s) => !s.hidden && !!studyVerified(s) && isOpen(s);
export const visibleStudies = () => S.studies.filter(isVisible);
export const trending = (n = 5) =>
  visibleStudies()
    .map((s) => ({ s, t: studyTrend(s) }))
    .sort((a, b) => b.t.score - a.t.score || String(b.s.postedAt).localeCompare(String(a.s.postedAt)))
    .slice(0, n);

/* ================= home ================= */
const TREND_MS = 7000;

// The three cards at the foot of the home page. Each one carries a photo, with the words
// over a scrim dark enough to stay readable whatever the picture is doing underneath.

/** The way on from the hero: a quiet arrow that carries you to the section under it. */
function ScrollOn({ to }) {
  const go = () => {
    const el = document.getElementById(to);
    if (el) el.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  };
  return (
    <button className="hscroll" type="button" onClick={go}>
      <span className="sr-only">Skip to trending studies</span>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <path d="M12 5v13M6 13l6 6 6-6" />
      </svg>
    </button>
  );
}

export function Home({ onApply, setStudyQuery }) {
  const top = trending(5);
  const n = visibleStudies().length;
  const [spot, setSpot] = useState(0);
  const [paused, setPaused] = useState(false);
  const idx = Math.min(spot, Math.max(0, top.length - 1));

  useEffect(() => {
    if (paused || reducedMotion() || top.length < 2) return;
    const t = setInterval(() => setSpot((i) => (i + 1) % top.length), TREND_MS);
    return () => clearInterval(t);
  }, [paused, top.length, idx]);

  const search = (e) => {
    e.preventDefault();
    setStudyQuery(new FormData(e.target).get("q").toString().trim());
    navigate("#/studies");
  };

  return (
    <>
      <section className="home-hero">
        <Globe />
        <div className="home-scrim" aria-hidden="true" />
        <div className="home-inner">
          <h1 className="tagline">
            Research needs <em>people</em>.
            <br />
            We’re building the place they meet.
          </h1>
          <form className="hsearch" role="search" onSubmit={search}>
            <label className="sr-only" htmlFor="hq">
              Search studies
            </label>
            <input id="hq" name="q" autoComplete="off" placeholder="Search studies: sleep, AI, families…" />
            <button className="hbtn solid" type="submit">
              Search
            </button>
          </form>
        </div>
        <ScrollOn to="trend" />
      </section>
      <div className="wrap">
        <section
          className={"home-sec trend" + (paused || reducedMotion() ? " paused" : "")}
          id="trend"
          aria-label="Trending studies"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)}
          onBlur={() => setPaused(false)}
        >
          <div className="intro">
            <div>
              <p className="eyebrow">
                <span className="pulse" aria-hidden="true" />
                Updated as people apply
              </p>
              <h2 className="h2big">Trending studies</h2>
              <p className="soft">Ranked by how many people have applied recently. New studies get a head start.</p>
            </div>
            <a className="btn btn-blue" href="#/studies">
              See all {n} studies
            </a>
          </div>
          {top.length ? (
            <div className="trend-body">
              <div className="spot" id="spot" aria-live="polite">
                <Spotlight entry={top[idx]} rank={idx + 1} onApply={onApply} />
              </div>
              <ol className="rank" id="rank">
                {top.map(({ s: x, t: tx }, i) => (
                  <li key={x.id}>
                    <button type="button" className={"ritem" + (i === idx ? " active" : "")} aria-pressed={i === idx} onClick={() => setSpot(i)}>
                      <span className="rnum">{String(i + 1).padStart(2, "0")}</span>
                      <span className="rbody">
                        <span className="rtitle">{x.title}</span>
                        <span className="rsub">
                          {x.field}, {x.format || "Online"}
                        </span>
                      </span>
                      <span className="rside">
                        <Spark vals={tx.weekly} />
                        <span className="rchips">
                          <TrendChips t={tx} />
                        </span>
                      </span>
                      <span className="rprog" aria-hidden="true">
                        <i style={{ animationDuration: `${TREND_MS}ms` }} />
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <div className="empty">
              <div>No studies posted yet.</div>
            </div>
          )}
        </section>
        <Partners />
        <Doors />
        <Money />

      </div>
    </>
  );
}

// What each side does here, in order. The title is what you see; the line under it is read
// only when you are on that step, which is what keeps the section short.
const WAYS = {
  take: {
    seg: "Taking part",
    c: "var(--blue)",
    tint: "var(--blue-tint)",
    cta: "Browse open studies",
    href: "#/studies",
    steps: [
      ["Find a study", "Every study here is from a researcher at a real institution, with the reward and the time it takes on the card."],
      ["Check who it is for", "Each study says who can take part, so you know before you apply."],
      ["Apply in a few taps", "Your details are saved once and sent only to the researcher running that study."],
      ["Take part, get paid", "The reward is funded before the study opens, and it is paid when you complete it."],
    ],
  },
  run: {
    seg: "Running a study",
    c: "var(--t1f)",
    tint: "var(--t1b)",
    cta: "Register as a researcher",
    href: "#/register?as=researcher",
    steps: [
      ["Prove who you are", "An institutional email, confirmed by a code. A government ID check is there if you want the stronger badge."],
      ["Post and fund it", "Set the budget, the reward and a closing date. We hold the money until the work is done."],
      ["Pick your participants", "Applications come in against your own criteria, with each person's rating beside them."],
      ["Run it and rate", "Share the details with the people you confirm, then rate the quality of the work afterwards."],
    ],
  },
};

// The money flow, one step at a time. Each step can be selected to read what happens there.
const FLOW_STEPS = [
  {
    t: "Researcher funds the study",
    d: "The researcher is charged for a place the moment somebody starts the study, not before. Places nobody takes are never charged for.",
    c: "var(--blue)", tint: "var(--blue-tint)",
    icon: <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18M7 15h3" /></>,
  },
  {
    t: "We hold the funds",
    d: "From that moment the reward is held with us and the researcher cannot take it back — not even if they change their mind about the person.",
    c: "var(--t1f)", tint: "var(--t1b)",
    icon: <><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
  },
  {
    t: "Participants are paid",
    d: "Each participant is paid their reward once they complete the study, whatever rating they receive.",
    c: "var(--green)", tint: "var(--green-tint)",
    icon: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  },
  {
    t: "Platform fee kept",
    d: "HumAIn Labs keeps a fee from each study to run the platform.",
    c: "var(--amber)", tint: "var(--amber-tint)",
    icon: <><path d="M6 18L18 6" /><circle cx="7.5" cy="7.5" r="1.8" /><circle cx="16.5" cy="16.5" r="1.8" /></>,
  },
];

/**
 * The money, as a line with four stops.
 *
 * It was a stack of four drop-downs, which made a simple sequence look like a form. A rail
 * reads as what it is — money moving from one hand to the next — and only the stop you
 * choose explains itself, so the section stays short.
 */
function MoneyFlow() {
  const [active, setActive] = useState(0);
  const step = FLOW_STEPS[active];
  return (
    <div className="mflow">
      <ol className="mflow-rail" aria-label="How the money moves">
        {FLOW_STEPS.map((s, i) => (
          <li key={s.t} className={"mflow-stop" + (i === active ? " on" : "")} style={{ "--c": s.c, "--tint": s.tint }}>
            <button type="button" aria-pressed={i === active} aria-describedby="mflow-panel" onClick={() => setActive(i)}>
              <span className="mflow-ico" aria-hidden="true">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  {s.icon}
                </svg>
              </span>
              <span className="mflow-n">Step {i + 1}</span>
              <span className="mflow-t">{s.t}</span>
            </button>
          </li>
        ))}
      </ol>
      <p className="mflow-panel" id="mflow-panel" style={{ "--c": step.c }} aria-live="polite">
        {step.d}
      </p>
    </div>
  );
}

/**
 * The two people the platform is for.
 *
 * It was two columns of prose, which meant reading both sides to find your own. Now you
 * pick a side and see four short steps; only the step you are on explains itself, so the
 * section holds a quarter of the words it did and says the same thing.
 */
function Doors() {
  const [side, setSide] = useState("take");
  const [step, setStep] = useState(0);
  const ways = WAYS[side];

  // The side swaps under a view transition where the browser has one, so the steps cross
  // over rather than blink. Without it, or for anyone who asked for less motion, it just swaps.
  const pick = (next) => {
    if (next === side) return;
    const swap = () => flushSync(() => { setSide(next); setStep(0); });
    if (document.startViewTransition && !reducedMotion()) document.startViewTransition(swap);
    else swap();
  };

  const onKey = (e) => {
    const go = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!go) return;
    e.preventDefault();
    const to = (step + go + ways.steps.length) % ways.steps.length;
    setStep(to);
    e.currentTarget.parentElement.parentElement.querySelectorAll("button")[to]?.focus();
  };

  return (
    <section className="home-sec ways-sec" aria-labelledby="ways-title">
      <div className="ways-top">
        <div>
          <h2 className="h2big" id="ways-title">How it works</h2>
          <p className="ways-tag">Whichever side you are on, it takes a few minutes to start.</p>
        </div>
        <div className="segs" data-side={side}>
          <span className="segs-pill" aria-hidden="true" />
          {Object.entries(WAYS).map(([k, w]) => (
            <button key={k} type="button" aria-pressed={side === k} onClick={() => pick(k)}>
              {w.seg}
            </button>
          ))}
        </div>
      </div>

      <div className="ways" style={{ "--acc": ways.c, "--acc-tint": ways.tint }}>
        <ol className="ways-steps" key={side}>
          {ways.steps.map(([t], i) => (
            <li key={t} style={{ "--i": i }} className={i === step ? "on" : ""}>
              <button type="button" aria-expanded={i === step} aria-controls="ways-detail" onClick={() => setStep(i)} onKeyDown={onKey}>
                <span className="ways-n">{String(i + 1).padStart(2, "0")}</span>
                <span className="ways-t">{t}</span>
              </button>
            </li>
          ))}
        </ol>

        <div className="ways-detail" id="ways-detail">
          <div className="ways-say">
            <p key={side + step}>{ways.steps[step][1]}</p>
            <a className="btn btn-solid" href={ways.href}>
              {ways.cta}
            </a>
          </div>
          <StepArt side={side} step={step} />
        </div>
      </div>
    </section>
  );
}

/**
 * The services the platform is actually built on, as a slow horizontal rail.
 *
 * Every name here does a job in the product — this is not a wall of logos standing in for
 * credibility. Hovering, focusing or tapping one says which job, in the strip underneath
 * rather than a floating tooltip: the rail clips what overflows it, and a line of text
 * under the names is easier to read than a bubble over a moving target anyway.
 *
 * Each mark sits on a white tile, unaltered and at a common optical height. Three of the
 * four are dark artwork, so a tile is what keeps them legible on the dark theme without
 * anyone recolouring somebody else's logo; the fourth arrived on white, and on a white
 * tile the difference does not show.
 */
const TECH = [
  { name: "Microsoft Azure", logo: azureLogo, w: 142, role: "Runs the site and holds the data, in the region the account is set up in." },
  { name: "Stripe", logo: stripeLogo, w: 96, role: "Checks that a researcher is who they say they are, before any study of theirs reaches a participant." },
  { name: "ROR", logo: rorLogo, w: 140, role: "The open register of research institutions. Every institution on a profile is matched against it." },
  { name: "Crossref", logo: crossrefLogo, w: 126, role: "Where a publication's details come from when a researcher adds one by DOI." },
];

function Partners() {
  // Null until something is pointed at, so the strip can say what it is for first.
  // The list is repeated to fill the rail, so this holds which rendered tile is under
  // the pointer as well as which service it is: keying on the service alone would light
  // up every copy of it at once.
  const [on, setOn] = useState(null);
  // Four marks do not fill a wide rail, so the list is repeated until it does.
  const run = [...TECH, ...TECH, ...TECH];
  const shown = on ? TECH[on.i] : null;

  const item = (t, i, key) => (
    <button
      type="button"
      className={"prail-item" + (on && on.key === key ? " on" : "")}
      key={key}
      onMouseEnter={() => setOn({ key, i })}
      onFocus={() => setOn({ key, i })}
      onBlur={() => setOn(null)}
      // Always set, never toggle: on a mouse the pointer has already set it, so a
      // toggle here would turn off what the person just clicked on.
      onClick={() => setOn({ key, i })}
      aria-describedby="prail-say"
    >
      <img src={t.logo} alt={t.name} style={{ width: t.w }} />
    </button>
  );

  return (
    <section className="home-sec prail-sec" aria-labelledby="partners-title">
      <div className="ways-top">
        <div>
          <h2 className="h2big" id="partners-title">What the platform runs on</h2>
          <p className="ways-tag">The services doing the work behind verification, publications and the site itself.</p>
        </div>
      </div>
      <div className="prail" onMouseLeave={() => setOn(null)}>
        <div className="prail-track">{run.map((t, i) => item(t, i % TECH.length, "a" + i))}</div>
        <div className="prail-track" aria-hidden="true">{run.map((t, i) => item(t, i % TECH.length, "b" + i))}</div>
      </div>
      <p className="prail-say" id="prail-say" aria-live="polite">
        {shown ? (
          <>
            <strong>{shown.name}</strong>
            <span> {shown.role}</span>
          </>
        ) : (
          <span className="soft">Hover or tap any of them to see what it does here.</span>
        )}
      </p>
    </section>
  );
}

/** Where the money goes, and what a rating is for. */
function Money() {
  return (
    <section className="home-sec" aria-labelledby="money-title">
      <div className="how-money">
        <h2 className="h2big" id="money-title" style={{ margin: 0 }}>
          How the money moves
        </h2>
        <p className="soft" style={{ marginTop: 6, maxWidth: "62ch" }}>
          A study is charged as each place is taken, not up front. The moment somebody starts, their
          reward is held and cannot be taken back — not even by the researcher.
        </p>
        <MoneyFlow />
        <div className="rating-note">
          <p className="small soft" style={{ margin: 0 }}>
            After each study the researcher rates the participant out of 5 for the quality of their work. A participant who consistently gives good data
            builds a strong rating, which helps them stand out to researchers, while a lower rating reflects work that didn't meet the researcher's
            standard. Either way, the reward is paid.
          </p>
        </div>
      </div>
    </section>
  );
}

function Spotlight({ entry: { s, t }, rank, onApply }) {
  return (
    <article className="spot-card" data-id={s.id}>
      <div className="spot-art">
        {/* The same picture the card in the list carries, so a study looks like itself
            wherever it turns up. No picture falls back to the generated pattern. */}
        {coverSrc(s.cover) ? <img className="cover-pic" src={coverSrc(s.cover)} alt="" /> : <Cover seed={s.id + "-spot"} label={s.field} />}
        <span className="spot-rank">#{rank} trending</span>
        <span className="chip spot-field">{s.field}</span>
      </div>
      <div className="spot-body">
        <div className="badges">
          <DeadlinePill study={s} />
          <VerifiedBadge v={studyVerified(s)} withDomain={false} />
          <TrendChips t={t} />
        </div>
        <h3>{s.title}</h3>
        <div className="small soft">
          {s.researcherName}, {s.institution}
          {studyGroupName(s) ? ` · ${studyGroupName(s)}` : ""}
        </div>
        <p className="small">{s.description}</p>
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
        {s.criteria && <div className="elig">Who can take part: {s.criteria}</div>}
        <div className="spark-box">
          <div className="small soft">Interest over the last 8 weeks</div>
          <Spark vals={t.weekly} w={320} h={64} area className="spark spark-lg" />
        </div>
        <div className="spot-act">
          <StudyAction study={s} full={false} onApply={onApply} solid />
        </div>
      </div>
    </article>
  );
}

/* ================= studies ================= */
export function Studies({ filters, setFilters, onApply, onNewStudy, onVerify }) {
  const f = filters;
  const [scope, setScope] = useState("all");
  // A researcher's own studies, including the ones that have finished — which is the
  // part the public list cannot show, since it only carries what is open.
  const me = AUTH.researcher;
  const mine = me ? S.studies.filter((s) => s.researcherId === me.id) : [];
  const done = (s) => s.closesAt && String(s.closesAt) < new Date().toISOString().slice(0, 10);
  const mineOpen = mine.filter((s) => !done(s));
  const minePast = mine.filter(done);
  const list = visibleStudies()
    .filter(
      (s) =>
        matches(f.q, [s.title, s.description, s.criteria, s.researcherName, s.institution, s.field, s.country]) &&
        (!f.field || s.field === f.field) &&
        (!f.country || s.country === f.country) &&
        (!f.format || s.format === f.format)
    )
    .sort(
      f.sort === "Closing soon"
        ? (a, b) => String(a.closesAt || "9999").localeCompare(String(b.closesAt || "9999"))
        : f.sort === "Trending"
        ? (a, b) => studyTrend(b).score - studyTrend(a).score
        : (a, b) => String(b.postedAt).localeCompare(String(a.postedAt))
    );
  return (
    <>
      <PageHero
        art="studies"
        title="Take part in research that matters"
        lede="Researchers post a short call here. Find one that fits, apply with the basics, and they'll get in touch directly."
      >
        {AUTH.researcher && (
          <button className="btn btn-solid" onClick={AUTH.researcher.verified ? onNewStudy : onVerify}>
            {AUTH.researcher.verified ? "Post a new study" : "Verify to post a study"}
          </button>
        )}
      </PageHero>
      <div className="wrap">
      <ScopeTabs scope={scope} setScope={setScope} mineCount={mine.length} labels={["All studies", "Your studies"]} />
      {scope === "mine" ? (
        <MineSection
          open={mineOpen}
          past={minePast}
          pastLabel={["finished study", "finished studies"]}
          renderCard={(s) => <StudyCard key={s.id} study={s} onApply={onApply} />}
          empty="None of your studies are open right now."
        />
      ) : (
      <Toolbar
        page="studies"
        filters={filters}
        setFilters={setFilters}
        hint="Search studies"
        noun={["study", "studies"]}
        count={list.length}
        total={visibleStudies().length}
        defs={[
          ["field", "All fields", uniq(visibleStudies().map((s) => s.field))],
          ["country", "All countries", uniq(visibleStudies().map((s) => s.country))],
          ["format", "Any format", ["Online", "In person", "Hybrid"]],
          ["sort", "Newest first", ["Closing soon", "Trending"]],
        ]}
      >
        {list.map((s) => (
          <StudyCard key={s.id} study={s} onApply={onApply} />
        ))}
      </Toolbar>
      )}
      </div>
    </>
  );
}

/* ================= global reach ================= */
export function Reach({ dark }) {
  const { backend } = useUI();
  const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
  // The page is a count of who is here, so it recounts when you open it rather than
  // showing whatever the totals were when the tab was first loaded. People register and
  // delete accounts while a tab sits open, and a stale figure here is simply wrong.
  const [at, setAt] = useState(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await backend.refreshPublic?.();
      } catch (e) {}
      if (alive) setAt(new Date());
    })();
    return () => {
      alive = false;
    };
  }, [backend]);
  const pCountries = S.stats.participantsByCountry || S.stats.byCountry || {};
  const rCountries = S.stats.researchersByCountry || {};
  const list = Object.entries(pCountries).sort((a, b) => b[1] - a[1]);
  const max = list[0]?.[1] || 1;
  // Countries with either participants or researchers, largest first, shown side by side.
  const countries = [...new Set([...Object.keys(pCountries), ...Object.keys(rCountries)])]
    .map((c) => ({ c, p: pCountries[c] || 0, r: rCountries[c] || 0 }))
    .sort((a, b) => b.p + b.r - (a.p + a.r))
    .slice(0, 12);
  const maxC = Math.max(1, ...countries.flatMap((x) => [x.p, x.r]));
  const participants = S.stats.participants ?? sum(pCountries);
  const researchers = S.stats.researchers ?? sum(rCountries);
  const openStudies = S.stats.openStudies ?? S.studies.length;
  const box = useRef(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fail = () => {
      el.innerHTML = '<div class="loading">The map couldn\'t load. The country list below still shows where participants are.</div>';
    };
    if (typeof window.jsVectorMap !== "function") return fail();
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    const toPts = (obj) => Object.entries(obj).map(([c, n]) => ({ ...countryInfo(c), n })).filter((p) => p.iso);
    const pPts = toPts(pCountries);
    const rPts = toPts(rCountries);
    const size = (n) => 4 + Math.sqrt(n) * 2.2;
    let map = null;
    try {
      map = new window.jsVectorMap({
        selector: el,
        map: "world",
        zoomOnScroll: false,
        zoomButtons: true,
        backgroundColor: "transparent",
        regionStyle: { initial: { fill: v("--map-land"), stroke: v("--paper-2"), strokeWidth: 0.4 }, hover: { fillOpacity: 0.85, cursor: "default" } },
        markers: [
          // Participants and researchers sit in different colours. Researchers are nudged slightly so both show in one country.
          ...pPts.map((p) => ({ name: `${p.name}: ${plural(p.n, "participant", "participants")}`, coords: [p.lat, p.lng], style: { initial: { fill: v("--blue"), r: size(p.n) } } })),
          ...rPts.map((p) => ({ name: `${p.name}: ${plural(p.n, "researcher", "researchers")}`, coords: [p.lat - 1.6, p.lng + 1.6], style: { initial: { fill: v("--amber"), r: size(p.n) } } })),
        ],
        markerStyle: {
          initial: { stroke: v("--card"), strokeWidth: 2, strokeOpacity: 1, fillOpacity: 0.95 },
          hover: { cursor: "pointer" },
        },
      });
    } catch (e) {
      fail();
    }
    return () => {
      try {
        map?.destroy();
      } catch (e) {}
      el.innerHTML = "";
    };
  }, [dark, S.stats]);

  return (
    <div className="wrap">
      <div className="intro">
        <div>
          <h1>Global reach</h1>
          <p className="soft">
            Where participants and researchers on HumAIn Labs are based. Hover a marker for the count.
            {at && (
              <>
                {" "}
                <span className="small">
                  Counted at{" "}
                  <time dateTime={at.toISOString()}>{at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>.
                </span>
              </>
            )}
          </p>
        </div>
      </div>
      <div className="stats">
        <div className="stat">
          <b>{participants}</b>
          <span className="small soft">registered participants</span>
        </div>
        <div className="stat">
          <b>{openStudies}</b>
          <span className="small soft">open studies</span>
        </div>
        <div className="stat">
          <b>{researchers}</b>
          <span className="small soft">researchers</span>
        </div>
      </div>
      <div className="mapbox">
        <div id="map" ref={box} />
      </div>
      <h2 className="h2sm" style={{ marginTop: 22 }}>Participants and researchers by country</h2>
      <div className="cmp-legend small">
        <span>
          <i className="dot dot-blue" aria-hidden="true" /> Participants
        </span>
        <span>
          <i className="dot dot-amber" aria-hidden="true" /> Researchers
        </span>
      </div>
      <div className="split" role="list" aria-label="Participants and researchers by country">
        {countries.map((x) => (
          <div className="split-item" key={x.c} role="listitem" aria-label={`${x.c}: ${x.p} participants, ${x.r} researchers`}>
            <div className="split-name">{x.c}</div>
            <div className="split-line">
              <span className="split-num blue">{x.p}</span>
              <div className="split-track">
                <i className="split-left" style={{ width: `${x.p + x.r ? (x.p / (x.p + x.r)) * 100 : 50}%` }} />
                <i className="split-right" style={{ width: `${x.p + x.r ? (x.r / (x.p + x.r)) * 100 : 50}%` }} />
              </div>
              <span className="split-num amber">{x.r}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MyApplications({ onWithdraw }) {
  if (role() === "researcher") {
    navigate("#/dashboard");
    return null;
  }
  if (!AUTH.user)
    return (
      <div className="wrap">
        <div className="intro">
          <div>
            <h1>Your applications</h1>
          </div>
        </div>
        <div className="empty">
          <div>Sign in to see the studies you've applied to.</div>
          <a className="btn btn-blue" href="#/auth?mode=signin&as=participant">
            Sign in
          </a>
        </div>
      </div>
    );
  const cards = [...S.myApps]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .map((a) => ({ a, s: byId("studies", a.studyId) }))
    .filter((x) => x.s);
  return (
    <div className="wrap">
      <div className="intro">
        <div>
          <h1>Your applications</h1>
          <p className="soft">Studies you've applied to.</p>
        </div>
      </div>
      {cards.length ? (
        <div className="grid">
          {cards.map(({ a, s }) => (
            <article className="card" key={a.id}>
              <div className="cover">
                <Cover seed={s.id} label={s.field} />
                <span className="chip">{s.field}</span>
              </div>
              <div className="body">
                <h3>{s.title}</h3>
                <div className="small soft">
                  {s.researcherName}, {s.institution}
                </div>
                <div className="small soft grow">Applied {fmtDate(a.date)}</div>
                <ApplicationStages app={a} />
                <div className="foot">
                  {a.status === "withdrawn" ? (
                    <span className="unverified">{a.withdrawReason === "eligibility" ? "Not eligible, withdrawn" : "Withdrew"} {fmtDate(a.withdrawnAt)}</span>
                  ) : (
                    <span className="small">The researcher will contact you at {a.email}</span>
                  )}
                  {a.status !== "withdrawn" && today() < s.closesAt && (
                    <button className="btn" type="button" onClick={() => onWithdraw?.(a, s)}>
                      Withdraw
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="empty">
          <div>You haven't applied to any studies yet.</div>
          <a className="btn btn-solid" href="#/studies">
            Browse open studies
          </a>
        </div>
      )}
    </div>
  );
}

/* ================= about ================= */
// Edit these to change the About page. The photo is bundled into the page at build time.
const CONTACT_EMAIL = SITE.contactEmail;
// The team. Replace the placeholder names, roles and bios before launch.
const FOUNDERS = [
  {
    name: "Dr Sasan Radan",
    role: "Founder",
    based: "",
    photo: founderPhoto,
    bio: "Started HumAIn to make it easier for research to reach the people it's about, and for researchers to find each other.",
    linkedin: "", // ← paste the LinkedIn profile URL here
  },
  {
    name: "Team member name", // ← placeholder
    role: "Role",
    based: "",
    photo: "",
    bio: "A line about what they do at HumAIn Labs.",
    linkedin: "",
  },
  {
    name: "Team member name", // ← placeholder
    role: "Role",
    based: "",
    photo: "",
    bio: "A line about what they do at HumAIn Labs.",
    linkedin: "",
  },
];
// Sponsors are grouped by tier. Replace the placeholder names and notes before launch.
const SPONSOR_TIERS = [
  { tier: "Gold", cls: "tier-gold", note: "Our lead supporters.", items: [{ name: "Sponsor name", note: "What they support." }] },
  { tier: "Silver", cls: "tier-silver", note: "Long-term supporters.", items: [{ name: "Sponsor name", note: "What they support." }] },
  { tier: "Standard", cls: "tier-standard", note: "Supporters of the platform.", items: [{ name: "Sponsor name", note: "What they support." }] },
];
const PARTNERS = [
  { name: "Partner name", kind: "University or research institute", note: "A line about what you work on together." },
  { name: "Partner name", kind: "Funder or industry partner", note: "A line about what you work on together." },
  { name: "Partner name", kind: "Participant community or charity", note: "A line about what you work on together." },
];

export function About() {
  // Contact used to live at the foot of this page. An old #/about?to=contact link, from a
  // bookmark or an email sent before the move, lands on the page it moved to.
  const route = useRoute();
  useEffect(() => {
    if (route.q.get("to") === "contact") navigate("#/help");
  }, [route]);
  return (
    <div className="wrap about">
      <section className="about-hero">
        <p className="eyebrow">About HumAIn Labs</p>
        <h1>Research needs people. We’re building the place they meet.</h1>
        <p className="lead soft">
          Most studies struggle to find the right participants, and most people never hear about the research they could take part in. HumAIn Labs puts
          open studies, verified researchers and research groups in one place, so both sides can find each other without cold emails and noticeboards.
        </p>
      </section>

      <section className="home-sec" id="hlg">
        <h2 className="h2big">Your HumAIn Labs identifier</h2>
        <div className="hlg-explain">
          <HlgBadge size={48} spin />
          <div>
            <p className="soft">
              Everyone listed on HumAIn Labs gets a permanent identifier, the way researchers get an ORCID iD. A research group's starts with HLG and
              looks like HLG-XXXX-XXXX-XX; a researcher's starts with HLR and looks like HLR-XXXX-XXXX-XX. Neither changes when someone renames,
              moves institution or changes their handle, so you can quote it on papers, adverts and applications.
            </p>
            <p className="soft small" style={{ marginTop: 8 }}>
              The last two characters are a check, so a mistyped ID is caught straight away rather than pointing at the wrong record. Wherever an ID
              appears, the HumAIn Labs badge sits beside it.
            </p>
          </div>
        </div>
      </section>

      <section className="home-sec">
        <h2 className="h2big">Meet the team</h2>
        <p className="soft" style={{ maxWidth: "66ch", marginTop: 8 }}>
          HumAIn Labs is built by people who have been on both sides of a study: waiting on recruitment that stalls, and hearing about research only
          once it has finished. The team is small, so you can reach us directly.
        </p>
        <div className="grid people-grid" style={{ marginTop: 20 }}>
          {FOUNDERS.map((f) => (
            <article className="card" key={f.name}>
              <div className="body">
                <div className="person">
                  {f.photo ? (
                    <img className="headshot" src={f.photo} alt={f.name} width="56" height="56" />
                  ) : (
                    <span className="headshot initials" aria-hidden="true">
                      {f.name.trim().slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <div style={{ minWidth: 0 }}>
                    <h3>{f.name}</h3>
                    <div className="small" style={{ color: "var(--blue)" }}>
                      {f.role}
                    </div>
                  </div>
                </div>
                {f.based && (
                  <div className="small soft" style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 8 }}>
                    <Flag country={f.based} /> {f.based}
                  </div>
                )}
                <p className="small grow" style={{ marginTop: 8 }}>
                  {f.bio}
                </p>
                {f.linkedin && (
                  <div className="foot">
                    <div className="btns">
                      <a className="btn btn-blue" href={f.linkedin} target="_blank" rel="noopener">
                        <Icon.linkedin /> LinkedIn
                      </a>
                    </div>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="home-sec">
        <div className="intro">
          <div>
            <h2 className="h2big">Partners</h2>
            <p className="soft">Institutions, funders and communities we work with.</p>
          </div>
        </div>
        <div className="partners">
          {PARTNERS.map((x, i) => (
            <div className="partner" key={i}>
              <span className="partner-mark" aria-hidden="true">
                {x.name.trim().slice(0, 1).toUpperCase()}
              </span>
              <div>
                <div className="pname">{x.name}</div>
                <div className="small soft">{x.kind}</div>
                {x.note && (
                  <p className="small soft" style={{ marginTop: 6 }}>
                    {x.note}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="home-sec">
        <div className="intro">
          <div>
            <h2 className="h2big">Sponsors</h2>
            <p className="soft">Organisations that fund HumAIn Labs, grouped by the level of their support.</p>
          </div>
        </div>
        <div className="sponsor-tiers">
          {SPONSOR_TIERS.map((t) => (
            <div className={"tier " + t.cls} key={t.tier}>
              <h3>
                <span className="tier-dot" aria-hidden="true" />
                {t.tier} sponsors
              </h3>
              <p className="small soft">{t.note}</p>
              {t.items.map((x, i) => (
                <div className="tier-logo" key={i}>
                  <strong>{x.name}</strong>
                  <div className="small soft">{x.note}</div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </section>

      <section className="home-sec about-cta">
        <h2>Want to work with us?</h2>
        <p className="soft">
          If your institution, funder or community would like to partner with HumAIn Labs, tell us what you have in mind and we'll take it from there.
        </p>
        <div className="actions">
          <a className="btn btn-solid" href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("Becoming a HumAIn Labs partner")}`}>
            <Icon.mail /> Contact us about partnering
          </a>
        </div>
      </section>

    </div>
  );
}

/**
 * The questions people actually arrive with, grouped by who is asking.
 *
 * Three groups rather than one long list, because a participant and a researcher want
 * different things and neither should have to read the other's half. The help page is the
 * only thing that reads this now: the home page used to carry a short version as well,
 * and two places asking the same questions was one too many.
 */
const FAQ = [
  {
    group: "Taking part",
    blurb: "For anyone thinking about joining a study, or part-way through one.",
    seg: "Taking part",
    items: [
      {
        q: "What is HumAIn Labs?",
        a: "A place to find research studies that pay, run by researchers whose identity and institution have been checked. You apply to the ones that fit, do the work, and get paid when the researcher confirms you finished.",
      },
      {
        q: "Does it cost anything to join?",
        a: "No. Taking part is free, and there is nothing to pay at any point. The money moves one way: from the researcher to you.",
      },
      {
        q: "How do I know a study is real?",
        a: "Only researchers who have verified both their identity and their institutional email can have a study shown to participants. Each profile carries a verification level you can see before you apply, and the institution is matched against the global research register.",
      },
      {
        q: "What happens to my answers?",
        a: "They go to the researcher running that study, and the terms they set out on the study page govern what happens next. We keep your application and the fact you completed it. Your contact details are never handed to anyone who hasn't accepted you onto a study.",
      },
      {
        q: "Can I withdraw after applying?",
        a: "Yes, at any point before you complete the work. A withdrawn application stops counting towards the study and nothing is held against you.",
      },
    ],
  },
  {
    group: "Running a study",
    blurb: "For researchers posting work, and the groups they run it with.",
    seg: "Running a study",
    items: [
      {
        q: "Who can post a study?",
        a: "Anyone with a verified researcher profile. That means an identity check and an email at a recognised institution. Until both are done your studies stay visible to you alone.",
      },
      {
        q: "How does verification work?",
        a: "You search for your institution against the global research register, confirm an email at its domain, and verify your identity. Each step raises your level, and the level is shown on your public profile so participants know what has been checked.",
      },
      {
        q: "Can I run a study as a group?",
        a: "Yes. Create a research group, add the people in it, and attach a study to it when you post. The group gets a page of its own with its studies, openings and publications.",
      },
      {
        q: "What if I add a colleague who doesn't agree?",
        a: "They are asked, not told. Listing somebody as a supervisor or a group member sends them a request, and the link only appears on either profile once they accept it.",
      },
    ],
  },
  {
    group: "Money and payments",
    blurb: "Fees, tax, and what happens when something goes wrong.",
    seg: "The money",
    items: [
      {
        q: "How much does HumAIn Labs keep?",
        a: `${FEE_PERCENT} on top of what participants are paid, and the researcher pays it. The figure a study advertises is the figure that reaches the person who did the work \u2014 nothing is taken out of a reward. A study is charged per place as each one is taken, not up front, so a study that doesn't fill is never charged for the places nobody took. The total is shown on the study form before a researcher commits to anything.`,
      },
      {
        q: "What happens if a study is cancelled, or never fills?",
        a: "Whatever has not been earned goes back to the researcher. Anyone who had already completed the work is still paid for it; cancelling a study does not cancel work that was done before it.",
      },
      {
        q: "Can a researcher lower the reward after I've applied?",
        a: "No. The reward, the budget, the number of participants and the closing dates are all locked the moment a study is posted \u2014 the researcher cannot change any of them afterwards, because people have already applied on the strength of them.",
      },
      {
        q: "Will I owe tax on what I earn?",
        a: "Probably, depending on where you live and how much you earn overall \u2014 in most places this counts as income and is yours to declare. We don't deduct anything at source and we can't advise on your situation, so check with your local tax authority if you're unsure.",
      },
      {
        q: "A researcher hasn't confirmed my completed study. What now?",
        a: "Tell us and we'll look into it. Get in touch with the study name and roughly when you finished, and we'll chase the researcher and sort out the reward.",
      },
    ],
  },
];

/**
 * The photographic band a page can open on, below the header and above everything else.
 *
 * Shared rather than copied: the help page and the studies page open the same way, and a
 * second hand-built copy of it would drift the first time one of them was adjusted.
 * Pages that use it also carry the `on-help` style body class, which drops the usual band
 * of padding above `main` so the picture meets the header.
 */
export function PageHero({ image, alt, title, lede, art, children }) {
  // A band with a drawing builds its own background out of the site's own colours
  // rather than carrying a photograph, so there is nothing for a reader to be told
  // about and nothing to load.
  const shot = !art && image;
  return (
    <section
      className={`page-hero${art ? " page-hero-art" : ""}`}
      data-art={art || undefined}
      style={shot ? { backgroundImage: `url(${image})` } : undefined}
      role={shot ? "img" : undefined}
      aria-label={shot ? alt : undefined}
    >
      <div className="page-hero-in">
        <h1>{title}</h1>
        {lede && <p>{lede}</p>}
        {children}
      </div>
      {/* The three directory pages carry a drawing of what they list. It is decoration
          and answers the pointer, so it sits outside the text and out of the reading
          order entirely. */}
      {art && <HeroArt kind={art} />}
    </section>
  );
}

/* ================= help and contact ================= */

/**
 * Everything someone stuck might need, on one page: the questions in full, a way to
 * narrow them down, and the addresses to write to when none of them fit.
 *
 * The home page carries a short version of the same questions, which is the right length
 * for somebody browsing. This is the long version, for somebody who came looking — so it
 * drops the groups and searches across all of them at once, because a person with a
 * problem does not know which of our three headings it lives under.
 */
export function Help() {
  const [tab, setTab] = useState(0);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(null);
  const needle = q.trim().toLowerCase();
  const rail = useRef(null);
  const head = useRef(null);
  const mark = useRef(null);

  /**
   * Two measurements the stylesheet cannot make for itself.
   *
   * The first lines the top group up with the heading beside it. Both are set in the same
   * family at different sizes, so matching the boxes leaves the words visibly off; what
   * has to match is the first baseline, and only the browser knows where that falls once
   * the heading has wrapped or the viewport has changed its clamp.
   *
   * The second puts a bar against whichever group is open, sized to that row rather than
   * to a guess, so it still fits when a label wraps onto two lines.
   */
  useEffect(() => {
    const r = rail.current;
    if (!r) return;
    const place = () => {
      const btn = r.querySelectorAll("button")[tab];
      const h = head.current;
      // Only worth doing while the groups stand in a column beside the heading. Narrow,
      // they sit in a row above it, where there is no shared baseline to find and the
      // offset would simply push them down the page.
      const beside = getComputedStyle(r).flexDirection === "column";
      if (!beside) r.style.marginTop = "";
      if (beside && h && btn) {
        // Drop the rail by the difference between the two first baselines, measured with
        // the offset already applied so it settles rather than compounding.
        // A margin rather than padding, because the rail usually needs to move up: its
        // first row sits lower than the heading to begin with, and clamping at zero
        // leaves the two a line apart.
        const now = parseFloat(r.style.marginTop || "0");
        const gap = h.getBoundingClientRect().top - (r.getBoundingClientRect().top - now);
        // Where the first baseline sits inside an element: half the leading, then the
        // ascent. 0.8 of the font size is the usual ascent for the faces in use here,
        // and being a pixel out matters far less than matching box tops, which at these
        // two sizes leaves the words visibly stepped.
        const base = (el) => {
          const cs = getComputedStyle(el);
          const size = parseFloat(cs.fontSize);
          const line = parseFloat(cs.lineHeight) || size * 1.3;
          return parseFloat(cs.paddingTop || "0") + (line - size) / 2 + size * 0.8;
        };
        const want = gap + base(h) - base(btn);
        // Bounded, so a surprising measurement cannot drag the column off the page.
        r.style.marginTop = `${Math.max(-48, Math.min(48, Math.round(want)))}px`;
      }
      if (mark.current && btn) {
        mark.current.style.setProperty("--m-y", `${Math.round(btn.offsetTop)}px`);
        mark.current.style.setProperty("--m-h", `${Math.round(btn.offsetHeight)}px`);
      }
    };
    place();
    const frame = requestAnimationFrame(place);
    const ro = new ResizeObserver(place);
    ro.observe(r);
    if (head.current) ro.observe(head.current);
    return () => { cancelAnimationFrame(frame); ro.disconnect(); };
  }, [tab, needle]);

  // Grouped while you are reading, and still grouped while you are searching — but a
  // search runs across all of them at once, because somebody who has typed "tax" wants
  // the answer and does not care which of three headings it was filed under.
  const match = (it) => (it.q + " " + it.a).toLowerCase().includes(needle);
  const groups = FAQ.map((g) => ({ ...g, items: needle ? g.items.filter(match) : g.items })).filter((g) => g.items.length);
  const found = groups.reduce((n, g) => n + g.items.length, 0);

  const row = (it, key, tag, i = 0) => {
    const on = open === key;
    return (
      <div className={"help-row" + (on ? " on" : "")} key={key} style={{ "--i": i }}>
        <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : key)}>
          <span className="help-qs">
            <span className="help-q">{it.q}</span>
            {/* Which group it came from, since a search crosses all three. */}
            {tag && <span className="help-tag">{tag}</span>}
          </span>
          <span className="help-mark" aria-hidden="true" />
        </button>
        <div className="help-a" {...(on ? {} : { inert: "" })}>
          <div>
            <p>{it.a}</p>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="help">
      <PageHero
        image="/img/help-hero.webp"
        alt="Threads of light across a dark background"
        title="How can we help you?"
        lede="The questions we're asked most, with straight answers. If yours isn't here, the addresses beside them reach a person."
      >
        <div className="hero-search">
            <Icon.search />
            <input
              type="search"
              value={q}
              maxLength="80"
              placeholder="Search the questions"
              aria-label="Search the questions"
              onChange={(e) => {
                setQ(e.target.value);
                setOpen(null);
              }}
            />
            {q && (
              <button type="button" className="hero-clear" onClick={() => { setQ(""); setOpen(null); }} aria-label="Clear the search">
                <Icon.x />
              </button>
            )}
        </div>
      </PageHero>

      <div className="wrap help-body">
        <div className="help-cols">
          {/* The groups stand in a column of their own, so the questions get the width
              and the addresses sit where somebody who has given up will look. */}
          <nav className="help-tabs" role="tablist" aria-label="Question groups" ref={rail} aria-hidden={needle ? "true" : undefined}>
            <span className="help-rail" ref={mark} aria-hidden="true" />
            {FAQ.map((g, i) => (
              <button
                key={g.group}
                type="button"
                role="tab"
                id={`help-tab-${i}`}
                aria-selected={i === tab}
                aria-controls="help-panel"
                className={i === tab && !needle ? "on" : undefined}
                onClick={() => {
                  setQ("");
                  setTab(i);
                  setOpen(null);
                }}
              >
                {g.seg}
                <span className="help-count">{g.items.length}</span>
              </button>
            ))}
          </nav>

          <div className="help-main">
            {/* Searching looks across every group at once and ignores the tabs:
                somebody who has typed "tax" wants the answer, not to guess which
                heading it sits under. */}
            {needle ? (
              <section className="help-results">
                <h2 className="help-h" ref={head}>
                  {found ? `${plural(found, "answer", "answers")} for \u201C${q.trim()}\u201D` : `Nothing matches \u201C${q.trim()}\u201D`}
                </h2>
                {found ? (
                  <div className="help-list">
                    {groups.flatMap((g) => g.items.map((it, i) => row(it, g.group + "|" + it.q, g.seg, i)))}
                  </div>
                ) : (
                  <p className="help-none">
                    Try a different word, or <a href={`mailto:${SITE.contactEmail}`}>write to us</a> and we'll
                    answer it directly.
                  </p>
                )}
              </section>
            ) : (
              <section className="help-panel" id="help-panel" role="tabpanel" aria-labelledby={`help-tab-${tab}`} key={FAQ[tab].group}>
                <h2 className="help-h" ref={head}>{FAQ[tab].group}</h2>
                <p className="help-blurb">{FAQ[tab].blurb}</p>
                <div className="help-list">{FAQ[tab].items.map((it, i) => row(it, FAQ[tab].group + "|" + it.q, null, i))}</div>
              </section>
            )}
          </div>
        </div>

        {/* Outside the two columns, so the sticky group rail is bounded by the
            questions it belongs to and cannot run on into this band. */}
        <ContactForm />
      </div>
    </div>
  );
}

/**
 * The way out of the help page when none of the questions was the one you had.
 *
 * Two topics rather than two addresses: the person says what kind of thing it is and
 * the message goes wherever that kind goes, so nobody has to work out which address
 * is which. The labels sit in the fields until there is something in them, which keeps
 * the panel quiet while leaving every field named for a screen reader throughout.
 *
 * Sending replaces the form with the acknowledgement rather than putting a message
 * above it, because what matters afterwards is that it went and where the reply will
 * come to.
 */
const CONTACT_TOPICS = [
  ["general", "General enquiry", "Anything about taking part, posting a study, or how any of this works.", "mail"],
  ["report", "Report something", "A study or a profile that looks wrong, misleading, or not what it says.", "alert"],
];
const MESSAGE_MAX = 4000;

function ContactForm() {
  const { backend } = useUI();
  const [topic, setTopic] = useState("general");
  const [sent, setSent] = useState(null);
  const [done, setDone] = useState(0); // how much of the form is filled in, 0 to 1
  const [left, setLeft] = useState(MESSAGE_MAX);
  const form = useRef(null);
  const picked = CONTACT_TOPICS.find(([id]) => id === topic);

  /* How far along the message is. A field counts when it would actually pass, not
     when it has something in it, so the drawing never runs ahead of the form. */
  const measure = () => {
    const f = form.current;
    if (!f) return;
    const want = ["name", "email", "message"];
    const hit = want.filter((n) => {
      const el = f.querySelector(`[name="${n}"]`);
      if (!el) return false;
      const v = el.value.trim();
      if (n === "message") return v.length >= 10;
      return !!v && el.validity.valid;
    });
    setDone(hit.length / want.length);
    const m = f.querySelector('[name="message"]');
    if (m) setLeft(MESSAGE_MAX - m.value.length);
  };

  return (
    <section className="help-contact" id="contact">
      <div className="cform">
        {/* The words on one side, the form on the other, so the heading is not a
            full-width band of its own above a second full-width band. */}
        <div className="cform-say">
          <span className="cform-eyebrow">
            <Icon.mail />
            Get in touch
          </span>
          <h2>{sent ? "Message sent" : "Didn't find what you came for?"}</h2>
          <p>
            {sent
              ? sent.preview
                ? "Nothing leaves your browser in the preview — on the live site this goes straight to the team."
                : sent.dev
                  ? "The local server took it, but there's no mail service here, so it hasn't gone anywhere."
                  : "A person reads every one, and the reply comes from a person too."
              : "Write to us. A person reads every one, and the reply comes from a person too."}
          </p>
          <ContactArt at={sent ? 1 : done} arrived={!!sent} />
        </div>

        {sent ? (
          <div className="cform-in cform-sent" role="status">
            {/* Not where a reply would come, when nothing was actually sent. */}
            {!sent.preview && !sent.dev && (
              <p className="cform-sent-t">
                The reply will come to <strong>{sent.email}</strong>.
              </p>
            )}
            <button className="btn" type="button" onClick={() => setSent(null)}>
              Send another
            </button>
          </div>
        ) : (
          <Form
            className="cform-in"
            onSubmit={async (d) => {
              const res = await backend.sendContact({ ...d, topic });
              setSent({ email: d.email, preview: !!(res && res.preview), dev: !!(res && res.dev) });
            }}
          >
            <div className="cform-grid" ref={form} onInput={measure} onChange={measure}>
              <div className="cform-pair">
                <Float label="Your name" name="name" autoComplete="name" required maxLength={120} />
                <Float label="Your email" name="email" type="email" autoComplete="email" required maxLength={254} />
              </div>

              <Topics topic={topic} onPick={setTopic} />
              <p className="cform-note">{picked[2]}</p>

              <div className="cfield-wrap">
                <Float
                  label={topic === "report" ? "What's wrong, and where" : "What can we help with?"}
                  name="message"
                  area
                  required
                  maxLength={MESSAGE_MAX}
                />
                {/* Only worth saying when it is nearly a problem. */}
                <span className="cform-left" data-near={left < 400 ? "1" : undefined} aria-hidden={left >= 400}>
                  {left} left
                </span>
              </div>

              {/* Not shown to anybody. Anything in it came from a robot. */}
              <label className="cform-trap" aria-hidden="true">
                Website
                <input type="text" name="website" tabIndex={-1} autoComplete="off" />
              </label>

              <SubmitButton className="btn btn-solid cform-send">Send message</SubmitButton>
            </div>
          </Form>
        )}
      </div>
    </section>
  );
}

/**
 * The two topics as one control with a marker that slides between them, rather than
 * two lamps switching independently — the same gesture as the rail against the open
 * question group further up this page. What each one covers is said in a line
 * underneath, which keeps the control itself to a single row.
 */
function Topics({ topic, onPick }) {
  const box = useRef(null);
  const mark = useRef(null);
  useEffect(() => {
    const m = mark.current;
    const on = box.current && box.current.querySelector("[data-on]");
    if (!on || !m) return;
    // Measured straight off the control. Correcting from wherever the marker
    // happens to be instead would read a position mid-transition and carry that
    // error into the next move, which is how it ended up stranded.
    const move = () => {
      const box = m.parentElement.getBoundingClientRect();
      const want = on.getBoundingClientRect();
      m.style.setProperty("--x", `${(want.left - box.left).toFixed(1)}px`);
      m.style.setProperty("--w", `${want.width.toFixed(1)}px`);
    };
    move();
    const ro = new ResizeObserver(move);
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [topic]);

  return (
    <div className="cseg" ref={box} role="radiogroup" aria-label="What's it about?">
      <span className="cseg-mark" ref={mark} aria-hidden="true" />
      {CONTACT_TOPICS.map(([id, label, , icon]) => {
        const Mark = Icon[icon];
        return (
          <label key={id} className="cseg-opt" data-on={topic === id ? "1" : undefined}>
            <input type="radio" name="topic" value={id} checked={topic === id} onChange={() => onPick(id)} />
            <Mark />
            {label}
          </label>
        );
      })}
    </div>
  );
}

/**
 * The line from the form to the person who reads it. The dot travels along the path
 * as the form is filled in, and the figure at the far end is drawn in the same hand
 * as the directory heroes — because it is the same claim: a person reads every one.
 *
 * The dot is placed with getPointAtLength rather than a CSS motion path, which keeps
 * it exact in every browser and costs nothing at this size.
 */
function ContactArt({ at, arrived }) {
  const line = useRef(null);
  const dot = useRef(null);
  useEffect(() => {
    const p = line.current;
    const d = dot.current;
    if (!p || !d) return;
    const pt = p.getPointAtLength(p.getTotalLength() * Math.max(0.02, Math.min(1, at)));
    d.setAttribute("cx", pt.x.toFixed(1));
    d.setAttribute("cy", pt.y.toFixed(1));
  }, [at]);

  return (
    <svg
      className="cart"
      data-here={at >= 1 ? "1" : undefined}
      data-arrived={arrived ? "1" : undefined}
      viewBox="0 24 320 74"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      {/* The whole way, faint; then the part already covered, over the top of it. */}
      <path className="cart-track" d={TRACK} />
      <path className="cart-gone" ref={line} d={TRACK} pathLength="1" style={{ "--at": at }} />
      <circle className="cart-dot" ref={dot} r="5" cx="6" cy="86" />
      {/* The person at the far end: a circle and a dome, as on the researchers hero. */}
      <g className="cart-who">
        <path className="cart-s" d="M236 92a25 32 0 0 1 50 0" pathLength="1" />
        <circle className="cart-s" cx="261" cy="44" r="14.5" pathLength="1" />
        <path className="cart-tick" d="M276 34l4.6 4.8 8 -9.6" pathLength="1" />
      </g>
    </svg>
  );
}

/** A field whose label sits inside it until there is something to say. */
function Float({ label, name, type = "text", area, required, maxLength, autoComplete }) {
  // The space is deliberate: a field whose placeholder is blank is never
  // :placeholder-shown, and that selector is what lifts the label — including when
  // the browser fills the field in itself, which no input event would have caught.
  const common = { name, required, maxLength, autoComplete, placeholder: " ", "aria-label": label };
  return (
    <div className={`cfield${area ? " cfield-area" : ""}`}>
      {area ? <textarea rows={4} {...common} /> : <input type={type} {...common} />}
      <span className="cfield-l">{label}</span>
      <span className="cfield-u" aria-hidden="true" />
    </div>
  );
}

/* From the button, up over the middle, to the person at the far end. */
const TRACK = "M6 86C66 86 78 54 134 48S206 64 232 66";

/* ================= sign in and register ================= */
const AUTH_COPY = {
  reset: {
    title: "Reset your password",
    eyebrow: "Forgotten password",
    steps: [
      ["Give us your email", "The address you registered with. We send a six-digit code to it."],
      ["Check your inbox", "The code lasts thirty minutes. If it hasn't arrived after a minute or two, look in your spam folder before asking for another."],
      ["Choose a new password", "Enter the code and the password you want. You'll be signed in straight away, and anywhere else still signed in on the old password is signed out."],
    ],
  },
  participant: {
    title: "Take part in research",
    steps: [
      ["Find a study", "Browse open studies from verified researchers, filtered by field, country and format."],
      ["Apply in a minute", "Send your name, age and country, plus anything the researcher should know."],
      ["Hear back directly", "Only the researcher running that study sees your details, and they contact you themselves."],
    ],
  },
  researcher: {
    title: "Recruit and collaborate",
    steps: [
      ["Create a verified profile", "Add your institution, field, LinkedIn and ORCID, then confirm your institution email for the Verified badge. Only verified researchers can post studies."],
      ["Build your research group", "Add members by @-mentioning other registered researchers, list your publications, and share openings for PhD students and collaborators."],
      ["Recruit participants", "Post a study with a closing date, and applications land in your researcher area. Only you can see who applied."],
    ],
  },
};

/**
 * Resetting a forgotten password, in two steps on one page.
 *
 * The address is asked for first and then left on screen, so the code that arrives has
 * something to belong to. Asking for a code says nothing about whether that address has an
 * account — the answer is the same either way — so the second step is shown whatever was
 * typed, and a wrong address simply never produces a code that works.
 */
function ResetForm({ onDone, onBack }) {
  const { backend } = useUI();
  const [sent, setSent] = useState(null);
  const [again, setAgain] = useState(false);
  // Asked before anything is typed: a form that takes an email address and then says it
  // cannot send has wasted the person's time and told them nothing they can act on.
  const [can, setCan] = useState(null);
  useEffect(() => {
    let alive = true;
    backend.features?.().then((f) => alive && setCan(f));
    return () => {
      alive = false;
    };
  }, [backend]);
  const noEmail = can && can.email === false && !can.codesShown;

  if (noEmail)
    return (
      <div className="stack">
        <p className="soft" style={{ margin: 0 }}>
          We can't send email at the moment, so we can't send you a code.
        </p>
        <p className="small soft" style={{ margin: 0 }}>
          <a href="#/about">Get in touch</a> and we'll sort your account out by hand. If you signed in with Microsoft or GitHub, that
          still works — there's no password on those accounts to reset.
        </p>
        <p className="small soft" style={{ margin: 0 }}>
          <button className="link" type="button" onClick={onBack}>
            Back to sign in
          </button>
        </p>
      </div>
    );

  if (!sent)
    return (
      <Form
        className="stack"
        onSubmit={async (d) => {
          const email = String(d.email || "").trim().toLowerCase();
          setSent({ email, ...(await backend.resetStart(email)) });
        }}
      >
        <p className="soft" style={{ margin: "0 0 4px" }}>
          Give us the address you registered with and we'll send you a six-digit code.
        </p>
        <Field label="Email">
          <input name="email" type="email" required autoComplete="email" autoFocus />
        </Field>
        <SubmitButton>Send me a code</SubmitButton>
        <p className="small soft" style={{ margin: 0 }}>
          <button className="link" type="button" onClick={onBack}>
            Back to sign in
          </button>
        </p>
      </Form>
    );

  return (
    <Form
      className="stack"
      onSubmit={async (d) => {
        await backend.resetConfirm({ email: sent.email, code: d.code, password: d.password });
        onDone();
      }}
    >
      <p className="soft" style={{ margin: "0 0 4px" }}>
        If <strong>{sent.email}</strong> has an account, a code is on its way to it. It lasts thirty minutes.
      </p>
      {sent.devCode && (
        <div className="demo-hint">
          No email service here, so the code is <strong>{sent.devCode}</strong>. On the deployed site it arrives in your inbox.
        </div>
      )}
      <Field label="The six-digit code">
        <input name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength="10" placeholder="000000" autoFocus />
      </Field>
      <Field
        label="New password"
        hint={<div className="counter" style={{ textAlign: "left" }}>At least {MIN_PASSWORD} characters. A short phrase you'll remember works well.</div>}
      >
        <input name="password" type="password" required minLength={MIN_PASSWORD} maxLength="200" autoComplete="new-password" />
      </Field>
      <SubmitButton>Set the new password</SubmitButton>
      <p className="small soft" style={{ margin: 0 }}>
        Nothing arrived?{" "}
        <button
          className="link"
          type="button"
          disabled={again}
          onClick={async () => {
            setAgain(true);
            try {
              setSent({ ...sent, ...(await backend.resetStart(sent.email)) });
            } catch (e) {
              setSent({ ...sent, note: e.message });
            }
            setTimeout(() => setAgain(false), 60000);
          }}
        >
          Send another
        </button>{" "}
        after a minute, or{" "}
        <button className="link" type="button" onClick={onBack}>
          go back
        </button>
        . Check your spam folder first.
      </p>
      {sent.note && <p className="small" style={{ margin: 0, color: "var(--amber)" }}>{sent.note}</p>}
    </Form>
  );
}

export function Auth({ route, afterAuth, setAfterAuth }) {
  const { backend, toast } = useUI();
  const asked = route.q.get("mode");
  const mode = asked === "register" ? "register" : asked === "reset" ? "reset" : "signin";
  const as = route.q.get("as") === "researcher" ? "researcher" : "participant";
  const switchTo = (key, val) => {
    const q = route.q;
    q.set(key, val);
    replaceRoute("#/auth?" + q.toString());
  };
  const Seg = ({ k, val, label, cur }) => (
    <button type="button" className="seg-btn" role="tab" aria-selected={val === cur} onClick={() => switchTo(k, val)}>
      {label}
    </button>
  );

  // Asking for the researcher side while already signed in is a request for the profile
  // form, not for a card about the account you happen to hold. Someone who has just
  // deleted a participant account and come back to register lands here.
  const wantsResearcher = route.q.get("as") === "researcher";
  useEffect(() => {
    if (!wantsResearcher) return;
    // Asking for the researcher side is what puts the account on it, menu and all.
    if (!AUTH.participant) setIntent("researcher");
    if (AUTH.user && !AUTH.researcher) navigate("#/profile/edit");
  }, [wantsResearcher, AUTH.user, AUTH.researcher]);

  if (AUTH.user) {
    // What the account actually holds, rather than what it is allowed to do: an account
    // with nothing on it yet is not a participant account.
    const holds = AUTH.researcher ? "researcher" : AUTH.participant ? "participant" : "none";
    return (
      <div className="wrap">
        <div className="auth-shell">
          <div className="auth-card">
            <h1 style={{ fontSize: "1.6rem" }}>You're signed in</h1>
            <p className="soft" style={{ margin: "8px 0 18px" }}>
              {holds === "none" ? (
                <>
                  Signed in as <strong>{AUTH.user.name}</strong>. You haven't set up a profile on this account yet — take part in studies, or
                  register as a researcher to run them.
                </>
              ) : (
                <>
                  Signed in as <strong>{AUTH.researcher?.name || AUTH.user.name}</strong> with a {holds} account.
                </>
              )}
            </p>
            <div className="actions">
              <a className="btn btn-solid" href={holds === "researcher" ? "#/dashboard" : "#/studies"}>
                {holds === "researcher" ? "Go to researcher area" : "Browse open studies"}
              </a>
              {holds !== "researcher" && (
                <a className="btn" href="#/profile/edit">
                  Register as a researcher
                </a>
              )}
              <button className="btn" onClick={() => backend.signOut()}>
                Sign out
              </button>
            </div>
            {/* The account, as opposed to the profile: this is where someone comes
                looking for it, having arrived on the sign-in page already signed in. */}
            <ChangePassword />
            <CloseAccount />
          </div>
        </div>
      </div>
    );
  }

  const c = mode === "reset" ? AUTH_COPY.reset : AUTH_COPY[as];
  // Where you land once you are in. A researcher registering goes to the profile form;
  // anyone else goes back to whatever they were trying to do before they were asked.
  const target =
    as === "researcher"
      ? mode === "register"
        ? "#/profile/edit"
        : "#/dashboard"
      : afterAuth?.hash && afterAuth.hash !== "#/" && afterAuth.hash !== "#"
      ? afterAuth.hash
      : "#/studies";

  const land = () => {
    const after = afterAuth;
    setAfterAuth(null);
    if (as === "researcher") {
      toast(AUTH.researcher ? `Signed in as ${AUTH.researcher.name}.` : "Now set up your researcher profile.");
      navigate(AUTH.researcher ? "#/dashboard" : "#/profile/edit");
      return;
    }
    toast(
      AUTH.researcher
        ? "This email has a researcher profile, so you're in the researcher view."
        : mode === "register"
        ? "Account created. You can apply to studies now."
        : "Signed in."
    );
    navigate(after?.hash && after.hash !== "#/" && after.hash !== "#" ? after.hash : AUTH.researcher ? "#/dashboard" : "#/studies");
    if (after?.then && !AUTH.researcher) setTimeout(after.then, 50);
  };

  const form = mode === "reset" ? (
    <ResetForm
      onDone={() => {
        toast("Password changed, and you're signed in.");
        navigate(AUTH.researcher ? "#/dashboard" : "#/studies");
      }}
      onBack={() => switchTo("mode", "signin")}
    />
  ) : (
    <>
      <Form
        id="auth-form"
        className="stack"
        onSubmit={async (d) => {
          const email = String(d.email || "").trim().toLowerCase();
          if (mode === "register") await backend.registerAccount({ name: d.name, email, password: d.password });
          else await backend.signInAccount({ email, password: d.password });
          land();
        }}
      >
        {mode === "register" && (
          <Field label="Full name">
            <input name="name" required maxLength="120" autoComplete="name" />
          </Field>
        )}
        <Field label={as === "researcher" ? "Email you use for research" : "Email"}>
          <input name="email" type="email" required autoComplete="email" />
        </Field>
        <Field
          label="Password"
          hint={mode === "register" ? <div className="counter" style={{ textAlign: "left" }}>At least {MIN_PASSWORD} characters. A short phrase you'll remember works well.</div> : null}
        >
          <input
            name="password"
            type="password"
            required
            minLength={mode === "register" ? MIN_PASSWORD : undefined}
            maxLength="200"
            autoComplete={mode === "register" ? "new-password" : "current-password"}
          />
        </Field>
        <SubmitButton>
          {mode === "register" ? (as === "researcher" ? "Register and set up profile" : "Create participant account") : "Sign in"}
        </SubmitButton>
      </Form>
      {mode === "signin" && (
        <p className="small soft" style={{ margin: "10px 0 0" }}>
          <button className="link" onClick={() => switchTo("mode", "reset")}>
            Forgotten your password?
          </button>
        </p>
      )}
      {backend.kind === "azure" ? (
        <>
          <p className="auth-or">
            <span>or</span>
          </p>
          <a className="btn provider" href={`/.auth/login/aad?post_login_redirect_uri=${encodeURIComponent("/" + target)}`}>
            <Icon.ms /> {mode === "register" ? "Register" : "Sign in"} with Microsoft
          </a>
          <a className="btn provider" href={`/.auth/login/github?post_login_redirect_uri=${encodeURIComponent("/" + target)}`}>
            <Icon.gh /> {mode === "register" ? "Register" : "Sign in"} with GitHub
          </a>
        </>
      ) : (
        <div className="demo-hint" style={{ marginTop: 14 }}>
          Preview: accounts are kept in this browser only.{" "}
          {mode === "signin" && <>Register first — a preview account doesn't carry over from the deployed site.</>}
        </div>
      )}
      {as === "researcher" && mode === "register" && (
        <p className="small soft" style={{ marginTop: 14 }}>
          Next you'll set up your researcher profile and verify your institution email.
        </p>
      )}
    </>
  );

  return (
    <div className="wrap">
      <div className="auth-shell">
        <aside className="auth-side">
          <p className="eyebrow" style={{ color: "#93A5FF" }}>
            {c.eyebrow || (as === "researcher" ? "For researchers" : "For participants")}
          </p>
          <h2>{c.title}</h2>
          <ol className="auth-steps">
            {c.steps.map(([t, d], i) => (
              <li key={t}>
                <span className="stepn">{i + 1}</span>
                <div>
                  <strong>{t}</strong>
                  <p>{d}</p>
                </div>
              </li>
            ))}
          </ol>
        </aside>
        <div className="auth-card">
          {mode !== "reset" && (
            <div className="seg" role="tablist" aria-label="Account type">
              <Seg k="as" val="participant" label="Participant" cur={as} />
              <Seg k="as" val="researcher" label="Researcher" cur={as} />
            </div>
          )}
          <h1 className="auth-title">
            {mode === "reset" ? "Reset your password" : mode === "register" ? "Create your account" : "Welcome back"}
          </h1>
          {mode !== "reset" && (
            <div className="tabs" role="tablist" aria-label="Sign in or register">
              <Seg k="mode" val="signin" label="Sign in" cur={mode} />
              <Seg k="mode" val="register" label="Register" cur={mode} />
            </div>
          )}
          {form}
          <p className="small soft auth-switch">
            {mode === "reset" ? null : mode === "register" ? (
              <>
                Already registered?{" "}
                <button className="link" onClick={() => switchTo("mode", "signin")}>
                  Sign in
                </button>
              </>
            ) : (
              <>
                New to HumAIn Labs?{" "}
                <button className="link" onClick={() => switchTo("mode", "register")}>
                  Register
                </button>
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}

/* ================= gates ================= */
export function ResearcherGate({ title }) {
  if (role() === "participant")
    return (
      <div className="wrap">
        <div className="intro">
          <div>
            <h1>{title}</h1>
          </div>
        </div>
        <div className="setup">
          <h2>This part of HumAIn Labs is for researchers</h2>
          <p className="soft">
            {AUTH.participant
              ? "You're signed in with a participant account. A researcher profile sits alongside it on the same account, so the studies you run stay separate from the ones you apply to."
              : "You're signed in, but this account has no researcher profile on it yet. Setting one up takes a minute and is what the researcher area runs on."}
          </p>
          <div className="actions">
            <a className="btn btn-solid" href="#/studies">
              Back to open studies
            </a>
            <a className="btn" href="#/profile/edit">
              Set up a researcher profile on this account
            </a>
          </div>
        </div>
      </div>
    );
  return (
    <div className="wrap">
      <div className="intro">
        <div>
          <h1>{title}</h1>
        </div>
      </div>
      <div className="setup">
        <h2>This part of HumAIn Labs is for researchers</h2>
        <p className="soft">Sign in with your researcher account to see the researcher directory, research groups and recruitment numbers.</p>
        <div className="actions">
          <a className="btn btn-solid" href="#/auth?mode=signin&as=researcher">
            Researcher sign in
          </a>
          <a className="btn" href="#/auth?mode=register&as=researcher">
            Register as a researcher
          </a>
        </div>
      </div>
    </div>
  );
}
