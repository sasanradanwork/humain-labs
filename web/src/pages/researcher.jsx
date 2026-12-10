// The researcher side: directory, group pages, the group editor and the researcher area.
import { useEffect, useRef, useState } from "react";
import { loadStripe } from "../lib/stripejs.js";
import { PubFigures } from "../components/charts.jsx";
import { PhotoField } from "../components/photo.jsx";
import { Avatar, Icon, LinkedInLink, ScholarLink, Cover, DeadlinePill, VerifiedBadge, UnverifiedBadge, sortByName } from "../components/ui.jsx";
import { GroupCard, MineSection, ScopeTabs, StudyCard, ResearcherCard, Toolbar, groupHref, researcherHref, lookingFor, APP_STAGES } from "../components/cards.jsx";
import { AUTH, S, appCount, byId, canEditGroup, groupStudies, groupsOf, memberResearchers, role, setIntent } from "../lib/store.js";
import { DAY_MS, fmtDate, FORMATS, gidKey, isOpen, makeHandle, matches, normCountry, OPENING_TYPES, plural, ROLE_SUGGESTIONS, sortName, today, uniq } from "../lib/util.js";
import { Field, Form, SubmitButton, navigate, replaceRoute, useUI } from "../lib/ui.jsx";
import { AuthorNames, ChoiceField, CountryField, CoverSearch, GroupSearch, InstitutionField, MultiPick, PersonSearch } from "../components/fields.jsx";
import { ChangePassword } from "../components/account.jsx";
import { HlgBadge } from "../components/hlg.jsx";
import { Repeater, YearSpan } from "../components/repeater.jsx";
import { cleanDoi } from "../lib/doi.js";
import { listsAuthor, wrongAuthorMessage } from "../lib/authors.js";
import { IdCheckPanel } from "../components/idcheck.jsx";
import { COUNTRY_NAMES, DISCIPLINES, EVENT_TYPES, FIELDS, POSITIONS } from "../lib/lists.js";
import { namesFromHarvard } from "../lib/harvard.js";
import { PageHero, ResearcherGate, isVisible } from "./public.jsx";
import { FEE_PERCENT, feeBreakdown, gbp } from "../lib/money.js";
import { EDUCATION, EMPLOYMENT, LANGUAGES, SEX, normalizeEligibility } from "../lib/eligibility.js";

export function groupByRef(ref) {
  if (!ref) return null;
  const key = gidKey(ref);
  return S.groups.find((g) => g.publicId && gidKey(g.publicId) === key) || S.groups.find((g) => g.id === ref) || null;
}

/* ================= researcher directory ================= */
export function Researchers({ filters, setFilters }) {
  const guest = role() !== "researcher";
  const f = filters;
  // Your own card is not in the directory: your profile lives under Profile, so the
  // list is other people. Visitors see only the profiles set to public.
  const everyone = S.researchers.filter(
    (r) => r.id !== AUTH.researcher?.id && (!guest || r.visibility === "public")
  );
  const list = everyone
    .filter(
      (r) =>
        matches(f.q, [r.name, "@" + r.handle, r.position, r.institution, r.department, r.field, r.country, r.bio]) &&
        (!f.field || r.field === f.field) &&
        (!f.discipline || r.discipline === f.discipline) &&
        (!f.country || r.country === f.country) &&
        (!f.institution || r.institution === f.institution) &&
        (!f.verified || r.verified)
    )
    .sort(sortByName);
  return (
    <>
      <PageHero
        art="researchers"
        title="Researchers"
        lede={
          guest
            ? "Researchers who have verified an institution email and chosen to be listed publicly. Sign in as a researcher to see everyone."
            : "Researchers across universities and countries. Open a card for their full profile, or see how the year is going on the leaderboard."
        }
      >
        <div className="page-hero-btns">
          <a className="btn" href="#/researchers/leaderboard">
            <Icon.trophy /> Leaderboard
          </a>
          {guest && (
            <a className="btn" href="#/profile/edit">
              <Icon.people /> Join as a researcher
            </a>
          )}
        </div>
        {/* Your own card is not in this list, which looks like a fault if nobody says so. */}
        {AUTH.researcher && (
          <p className="page-hero-note">
            Yours isn't here — it's under <a href="#/profile">Profile</a>.
            {!AUTH.researcher.verified && " It won't be listed publicly until you verify your institution email."}
          </p>
        )}
      </PageHero>
      <div className="wrap">
      <Toolbar
        page="researchers"
        filters={filters}
        setFilters={setFilters}
        hint="Search by name, @handle or topic"
        noun={["researcher", "researchers"]}
        count={list.length}
        total={everyone.length}
        toggle={{ key: "verified", label: "Verified only" }}
        defs={[
          ["discipline", "All disciplines", DISCIPLINES.filter((d) => everyone.some((r) => r.discipline === d))],
          ["field", "All fields", uniq(everyone.map((r) => r.field))],
          ["institution", "All institutions", uniq(everyone.map((r) => r.institution))],
          ["country", "All countries", uniq(everyone.map((r) => r.country))],
        ]}
      >
        {list.map((r) => (
          <ResearcherCard key={r.id} researcher={r} />
        ))}
      </Toolbar>
      </div>
    </>
  );
}

/* ================= group directory ================= */
export function Groups({ filters, setFilters }) {
  const f = filters;
  const [scope, setScope] = useState("all");
  // The groups you lead or belong to. Unlike studies these do not expire, so the
  // second section is the ones you only belong to rather than ones that have ended.
  const me = AUTH.researcher;
  const mine = me ? groupsOf(me.id) : [];
  const leads = (g) => /lead/i.test((g.members || []).find((m) => m.researcherId === me.id)?.role || "");
  const mineLed = mine.filter(leads);
  const mineIn = mine.filter((g) => !leads(g));
  // Signed-out visitors and participants see only public group pages.
  const pool = AUTH.researcher ? S.groups : S.groups.filter((g) => g.visibility === "public");
  const list = pool
    .filter((g) => {
      const w = lookingFor(g);
      return (
        matches(f.q, [
          g.name,
          g.institution,
          g.field,
          g.country,
          g.summary,
          (g.focus || []).join(" "),
          memberResearchers(g).map((m) => m.r.name + " @" + m.r.handle).join(" "),
          g.publicId || "",
          g.ror || "",
        ]) &&
        (!f.field || g.field === f.field) &&
        (!f.country || g.country === f.country) &&
        (!f.looking || w.includes(f.looking)) &&
        (!f.open || w.length > 0)
      );
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <PageHero
        art="groups"
        title="Research groups"
        lede="Labs and research groups. Open one to see who's in it, what they've published, and whether they're looking for people."
      >
        {AUTH.researcher && (
          <a className="btn" href="#/groups/new">
            Create a research group
          </a>
        )}
      </PageHero>
      <div className="wrap">
      <ScopeTabs scope={scope} setScope={setScope} mineCount={mine.length} labels={["All groups", "Your groups"]} />
      {scope === "mine" ? (
        <MineSection
          open={mineLed}
          past={mineIn}
          pastLabel={["group you're a member of", "groups you're a member of"]}
          renderCard={(g) => <GroupCard key={g.id} group={g} />}
          empty="You don't lead a group yet."
          emptyAction={
            <a className="btn" href="#/groups/new">
              Create a research group
            </a>
          }
        />
      ) : (
      <Toolbar
        page="groups"
        filters={filters}
        setFilters={setFilters}
        hint="Search groups or members"
        noun={["group", "groups"]}
        count={list.length}
        total={S.groups.length}
        toggle={{ key: "open", label: "Only groups recruiting" }}
        defs={[
          ["field", "All fields", uniq(S.groups.map((g) => g.field))],
          ["country", "All countries", uniq(S.groups.map((g) => g.country))],
          ["looking", "Looking for anyone", uniq(S.groups.flatMap((g) => lookingFor(g)))],
        ]}
      >
        {list.map((g) => (
          <GroupCard key={g.id} group={g} />
        ))}
      </Toolbar>
      )}
      </div>
    </>
  );
}

/* ================= a group's page ================= */
export function GroupPage({ route, onApply }) {
  const { toast } = useUI();
  const g = groupByRef(route.id);
  // Arrived by internal id or a differently punctuated ID? Swap in the canonical address.
  useEffect(() => {
    if (!g) return;
    const want = groupHref(g);
    if (location.hash !== want) history.replaceState(null, "", want);
  }, [g, route.id]);

  if (!g)
    return (
      <div className="wrap">
        <a className="back" href="#/groups">
          ← Back to research groups
        </a>
        <div className="empty" style={{ marginTop: 16 }}>
          <div>This group isn't listed any more.</div>
          <a className="btn" href="#/groups">
            See all research groups
          </a>
        </div>
      </div>
    );

  const gs = groupStudies(g);
  const recruited = gs.reduce((n, s) => n + appCount(s.id), 0);
  const openings = g.openings || [];
  const mem = memberResearchers(g);
  // Public pages for visitors carry a member count only; names are shown to signed-in researchers.
  const memberTotal = g.members ? mem.length : g.memberCount || 0;
  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(g.publicId);
      toast("Group ID copied.");
    } catch (e) {
      toast(g.publicId);
    }
  };

  return (
    <div className="wrap">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <a className="back" href="#/groups">
          ← Back to research groups
        </a>
        {canEditGroup(g) && (
          <a className="btn btn-blue" href={`${groupHref(g)}/edit`}>
            Edit group page
          </a>
        )}
      </div>
      <div className="ghero" style={{ marginTop: 14 }}>
        <Cover seed={g.id + "-hero"} label={g.field} />
        <div className="shade" />
        <div className="t">
          <span className="chip">{g.field}</span>
          <h1>{g.name}</h1>
          <div className="small" style={{ opacity: 0.88, marginTop: 4 }}>
            {g.institution}, {g.country}
            {g.founded ? `. Founded ${g.founded}` : ""}
          </div>
        </div>
      </div>
      <div className="idbar">
        {g.publicId && (
          <span className="idchip" title="This group's permanent HumAIn Labs identifier. Quote it on papers, adverts and applications.">
            <HlgBadge size={16} />
            <span className="idlabel">Group ID</span>
            <code>{g.publicId}</code>
            <button className="link small" onClick={copyId}>
              Copy
            </button>
          </span>
        )}
        {g.ror && (
          <a
            className="idchip"
            href={`https://ror.org/${g.ror}`}
            target="_blank"
            rel="noopener"
            title="The institution's entry in the Research Organization Registry"
          >
            <span className="idlabel">ROR</span>
            <code>{g.ror}</code>
            {g.rorName && <span className="small soft">{g.rorName}</span>}
          </a>
        )}
      </div>
      <div className="metrics">
        <div>
          <b>{memberTotal}</b>
          <span>Members</span>
        </div>
        <div>
          <b>{gs.length}</b>
          <span>Active studies</span>
        </div>
        <div>
          <b>{recruited}</b>
          <span>Participants recruited</span>
        </div>
      </div>
      <div className="two">
        <div>
          <section className="sec">
            <h2>About the group</h2>
            <p style={{ lineHeight: 1.7, whiteSpace: "pre-line" }}>{g.about || g.summary}</p>
            {(g.focus || []).length > 0 && (
              <div className="badges" style={{ marginTop: 14 }}>
                {g.focus.map((f) => (
                  <span className="badge" key={f}>
                    {f}
                  </span>
                ))}
              </div>
            )}
          </section>
          <section className="sec">
            <h2>Looking for</h2>
            {!openings.length && !gs.length && (
              <div className="opening">
                <span className="soft small">This group isn't recruiting right now. You can still get in touch about collaborating.</span>
              </div>
            )}
            {openings.map((o) => (
              <div className="opening job" key={o.title}>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <div className="k">{o.type}</div>
                  <h3>{o.title}</h3>
                  {o.detail && (
                    <p className="small soft" style={{ marginTop: 4 }}>
                      {o.detail}
                    </p>
                  )}
                  {o.deadline && (
                    <p className="small soft" style={{ marginTop: 6 }}>
                      Apply by {fmtDate(o.deadline)}
                    </p>
                  )}
                </div>
                <a className="btn btn-blue" style={{ background: "var(--card)" }} href={`mailto:${g.email}?subject=${encodeURIComponent(`${o.type}: ${o.title}`)}`}>
                  Enquire
                </a>
              </div>
            ))}
            {gs.map((s) => (
              <div className="opening" key={s.id}>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <div className="k">Study participants</div>
                  <h3>{s.title}</h3>
                  <p className="small soft" style={{ marginTop: 4 }}>
                    {s.description}
                  </p>
                  {s.criteria && (
                    <p className="elig" style={{ marginTop: 6 }}>
                      Who can take part: {s.criteria}
                    </p>
                  )}
                </div>
                {S.myApps.some((a) => a.studyId === s.id) ? (
                  <button className="btn" disabled>
                    You've applied
                  </button>
                ) : role() === "researcher" ? (
                  <span className="small soft">Participants apply from their own accounts.</span>
                ) : (
                  <button className="btn btn-blue" onClick={() => onApply(s)}>
                    Apply to take part
                  </button>
                )}
              </div>
            ))}
          </section>
        </div>
        <aside>
          <section className="sec">
            <div className="sec-head">
              <h2>Who's in the group</h2>
              <a className="link small" href="#/researchers">
                All researchers →
              </a>
            </div>
            <div className="members">
              {!g.members && <p className="soft small">Members are shown to signed-in researchers.</p>}
              {mem.map((m) => (
                <div className="person" key={m.researcherId}>
                  <Avatar name={m.r.name} size={42} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: ".92rem" }}>
                      <a className="plain" href={researcherHref(m.r)}>
                        {m.r.name}
                      </a>
                    </div>
                    <div className="small" style={{ color: /lead/i.test(m.role) ? "var(--blue)" : "var(--ink-soft)" }}>
                      {m.role}
                      {m.researcherId === g.ownerId && <span className="lead-tag">Lead</span>}
                      {m.researcherId === g.deputyId && (
                        <span className="lead-tag second" title="Takes the group on if the lead leaves">
                          Second lead
                        </span>
                      )}
                    </div>
                    <div className="handle">@{m.r.handle}</div>
                    {m.r.verified && (
                      <div style={{ marginTop: 4 }}>
                        <VerifiedBadge v={m.r.verified} withDomain={false} />
                      </div>
                    )}
                  </div>
                  <span className="mlinks">
                    <LinkedInLink url={m.r.linkedin} className="link li-link" />
                    <ScholarLink url={m.r.scholar} className="link li-link" />
                  </span>
                </div>
              ))}
            </div>
            {g.grants ? (
              <p className="small soft" style={{ marginTop: 10 }}>
                {plural(Number(g.grants), "active grant", "active grants")}
              </p>
            ) : null}
          </section>
          <a className="btn btn-solid btn-full" href={`mailto:${g.email}?subject=${encodeURIComponent("Getting in touch via HumAIn Labs")}`}>
            <Icon.mail /> Contact the group
          </a>
          <p className="small soft" style={{ marginTop: 8, textAlign: "center" }}>
            {g.email}
            {g.website && (
              <>
                <br />
                <a href={g.website} target="_blank" rel="noopener">
                  Group website
                </a>
              </>
            )}
          </p>
        </aside>
      </div>
    </div>
  );
}

/* ================= researcher area ================= */
function SignInPrompt({ title, text }) {
  return (
    <>
      <div className="intro">
        <div>
          <h1>{title}</h1>
        </div>
      </div>
      <div className="setup">
        <h2>Sign in first</h2>
        <p className="soft">{text}</p>
        <div className="actions">
          <a className="btn btn-solid" href="#/auth?mode=signin&as=researcher">
            Researcher sign in
          </a>
          <a className="btn" href="#/auth?mode=register&as=researcher">
            Register as a researcher
          </a>
        </div>
      </div>
    </>
  );
}
const SetupPrompt = () => (
  <div className="setup">
    <h2>Set up your researcher profile</h2>
    <p className="soft">
      Your profile puts you in the researcher directory, lets other researchers add you to their groups with @, and lets you create groups and post
      studies.
    </p>
    <a className="btn btn-solid" href="#/profile/edit">
      Set up profile
    </a>
  </div>
);


// A date that is fixed once the study is posted, shown as plain text in its place.
/**
 * A date that cannot change. It is still sent with the form: the server asks for the
 * whole study on an edit, so a value that is only shown and never submitted comes
 * back as a missing required field and the save fails.
 */
function LockedDate({ label, name, value }) {
  return (
    <Field label={label}>
      <p className="locked-val">
        {value ? fmtDate(value) : "Not set"} <span className="small soft">fixed</span>
      </p>
      {name && <input type="hidden" name={name} value={value || ""} readOnly />}
    </Field>
  );
}

/**
 * What this study is likely to recruit, said before it is published rather than
 * discovered afterwards.
 *
 * A researcher who posts knowing the pool is thirty and gets thirty has had a good
 * experience; one who assumed a hundred and got thirty has been let down, with the
 * same outcome. So this says what is known and admits what isn't — with few enough
 * studies behind it there is no rate worth quoting, and it says that instead of
 * inventing one.
 *
 * Field, country and format live in the form as plain selects, so they are read from
 * the form itself and watched for changes, the same way the picture search does.
 */
function ReachPreview({ participantsWanted }) {
  const { backend } = useUI();
  const box = useRef(null);
  const [where, setWhere] = useState({ field: "", country: "", format: "Online", eligibility: null });
  const [out, setOut] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const form = box.current && box.current.closest("form");
    if (!form) return;
    const read = () => {
      const get = (n) => (form.querySelector(`[name="${n}"]`) || {}).value || "";
      // The screening fields can hold several answers each, so every input under the
      // name counts, not just the first.
      const all = (n) => [...form.querySelectorAll(`[name="${n}"]`)].map((el) => el.value).filter(Boolean);
      setWhere({
        field: get("field"),
        country: get("country"),
        format: get("format") || "Online",
        eligibility: {
          ageMin: get("ageMin"), ageMax: get("ageMax"),
          countries: all("countries"), languages: all("languages"),
          employment: all("employment"), education: all("education"), sex: all("sex"),
        },
      });
    };
    read();
    form.addEventListener("change", read);
    form.addEventListener("input", read);
    return () => {
      form.removeEventListener("change", read);
      form.removeEventListener("input", read);
    };
  }, []);

  const want = Number(participantsWanted) || 0;
  useEffect(() => {
    if (!want) return setOut(null);
    // Typing a number should not fire a request per keystroke.
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await backend.studyForecast({ participantsWanted: want, ...where });
        if (live) {
          setOut(r);
          setFailed(false);
        }
      } catch {
        // A forecast is a courtesy. If it cannot be worked out, the form still works.
        if (live) setFailed(true);
      }
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [want, where.field, where.country, where.format, JSON.stringify(where.eligibility), backend]);

  if (!want || failed) return <div ref={box} hidden />;
  return (
    <div className="reach" ref={box} aria-live="polite">
      {!out ? (
        <p className="reach-lede">Working out what you could expect…</p>
      ) : (
        <>
          <p className="reach-lede">
            {out.screened ? (
              <>
                <b>{out.fit}</b> of the <b>{out.ready}</b> people who could apply today match what you're
                screening for.
              </>
            ) : (
              <>
                <b>{out.ready}</b> {out.ready === 1 ? "person could" : "people could"} apply today
                {out.here !== out.ready && where.country ? (
                  <>
                    , <b>{out.here}</b> of them in {where.country}
                  </>
                ) : null}
                .
              </>
            )}
          </p>
          {/* Unanswered is not unsuitable, and the two call for opposite fixes: loosen
              the criteria, or wait for profiles to fill in. */}
          {out.screened && out.unanswered > 0 && (
            <p className="reach-note">
              Another <b>{out.unanswered}</b> haven't filled in what you're screening on, so they can't be
              matched either way. {out.unfit > 0 ? `${out.unfit} don't match.` : ""}
            </p>
          )}
          {out.short && (
            <p className="reach-warn">
              You're asking for {out.asked}, so this study can't fill as it stands. Ask for fewer, or
              expect to run it longer while the pool grows.
            </p>
          )}
          {out.likely !== null ? (
            <p className="reach-note">
              Studies {out.sameField && where.field ? `in ${where.field.toLowerCase()}` : "here"} have filled about{" "}
              <b>{Math.round(out.fillRate * 100)}%</b> of the places they asked for
              {/* Rounding a small study against a low rate lands on zero, and "around
                  0 people" tells a researcher nothing. Say what it means instead. */}
              {out.likely === 0 ? (
                <>, which on that history wouldn't fill yours at all</>
              ) : (
                <>
                  , which would be around <b>{out.likely}</b> {out.likely === 1 ? "person" : "people"} for yours
                </>
              )}
              . Based on {out.basis} {out.basis === 1 ? "study" : "studies"}, so treat it loosely.
            </p>
          ) : (
            <p className="reach-note">
              There aren't enough finished studies yet to say how fully one like this tends to fill, so
              there's no rate to go on — only the number above.
            </p>
          )}
          {out.distanceMatters && (
            <p className="reach-note">
              {out.elsewhere} of them are outside {where.country}, which matters for a study somebody has
              to turn up to.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/**
 * What the study will cost, worked out as they type.
 *
 * The fee goes on top rather than coming out of a total, because "100 people at £8 is
 * £960" is the question a researcher asked, and "your £1,000 only reaches 80 of them"
 * is not. There is nothing to overspend and nothing to balance: the places and the
 * reward are the only two numbers, and the rest is arithmetic.
 */
function CostPreview({ participantsWanted, rewardEach }) {
  const split = feeBreakdown(participantsWanted, rewardEach);
  const n = split.places;
  if (!n || !Number(rewardEach)) return null;
  return (
    <div className="cost" aria-live="polite">
      <div className="cost-row">
        <span>
          {n} {n === 1 ? "place" : "places"} &times; {gbp(split.rewardEach)}
        </span>
        <b>{gbp(split.rewards)}</b>
      </div>
      <div className="cost-row">
        <span>Platform fee ({FEE_PERCENT})</span>
        <b>{gbp(split.fee)}</b>
      </div>
      <div className="cost-row sum">
        <span>If every place is taken</span>
        <b>{gbp(split.total)}</b>
      </div>
      <p className="small soft" style={{ margin: "10px 0 0" }}>
        You're charged {gbp(split.perPlace)} each time somebody starts the study, not up front. If
        you only fill half the places you pay for half. Each participant is paid{" "}
        {gbp(split.rewardEach)}, and that doesn't change once the study is posted.
      </p>
    </div>
  );
}

export function StudyEditor({ route, onDelete }) {
  const { backend, toast } = useUI();
  const me = AUTH.researcher;
  const editing = route.id !== "new";
  const existing = editing ? byId("studies", route.id) : null;
  const canEdit = !editing || (!!existing && !!me && existing.researcherId === me.id);

  if (!AUTH.user)
    return (
      <div className="wrap">
        <SignInPrompt title="Post a study" text="Sign in with your researcher account to post or change a study." />
      </div>
    );
  if (!me) {
    sessionStorage.setItem("after-profile", location.hash);
    return (
      <div className="wrap">
        <div className="intro">
          <div>
            <h1>Post a study</h1>
            <p className="soft">You need a researcher profile before you can post a study.</p>
          </div>
        </div>
        <SetupPrompt />
      </div>
    );
  }
  if (!canEdit)
    return (
      <div className="wrap">
        <a className="back" href="#/studies">
          &larr; Studies
        </a>
        <div className="empty" style={{ marginTop: 16 }}>
          <div>This study doesn't exist, or it was posted by another researcher.</div>
        </div>
      </div>
    );
  // Unverified researchers can look around but not post.
  if (!(me.verified && me.idVerified))
    return (
      <div className="wrap">
        <a className="back" href="#/studies">
          &larr; Studies
        </a>
        <div className="empty" style={{ marginTop: 16 }}>
          <div>View-only mode. Verify your institution email and identity to post or change a study.</div>
          <a className="btn btn-blue" href="#/profile">
            Go to your researcher area
          </a>
        </div>
      </div>
    );

  const s = existing || { field: me.field, country: me.country, format: "Online" };
  // Cleaned before it reaches the fields, so an older study with no criteria shows
  // empty boxes rather than undefined ones.
  const e = normalizeEligibility(s.eligibility, COUNTRY_NAMES);
  const mine = groupsOf(me.id);
  const maxDate = new Date(Date.now() + 365 * DAY_MS).toISOString().slice(0, 10);
  // Dates and money participants depend on are fixed once the study is posted.
  const locked = !!existing;
  const back = existing ? `#/studies/${encodeURIComponent(existing.id)}` : "#/studies";

  return (
    <div className="wrap">
      <StudyForm
        s={s}
        e={e}
        me={me}
        mine={mine}
        existing={existing}
        locked={locked}
        maxDate={maxDate}
        back={back}
        onDelete={onDelete}
      />
    </div>
  );
}

/* The sections, in the order they are worked through. `needs` lists what has to be
   filled in before a section counts as done, which is what the rail reports. */
const STUDY_PARTS = [
  { id: "about", n: "The study", needs: ["title", "field", "country"], hint: "What it is and where it sits" },
  { id: "involved", n: "What's involved", needs: ["description", "criteria"], hint: "What a participant actually does" },
  { id: "places", n: "Places and reward", needs: ["participantsWanted", "rewardEach"], hint: "How many, and what each is paid" },
  { id: "who", n: "Who can take part", needs: [], hint: "Optional screening" },
  { id: "when", n: "Timeline", needs: ["closesAt", "eligibilityStart", "eligibilityEnd", "experimentStart", "experimentEnd", "validationEnd", "endDate"], hint: "Six dates, in order" },
];

/**
 * Posting a study asks about twenty-five questions, which as one column is a wall.
 *
 * So: the questions on the right in named sections, and on the left a rail that says
 * which are done and what is left, with the card a participant will see built
 * underneath it as the answers come in. The rail follows the section being worked on
 * rather than needing to be driven, and nothing is hidden behind a step — editing one
 * field on a posted study should never mean walking through a wizard.
 */
function StudyForm({ s, e, me, mine, existing, locked, maxDate, back, onDelete }) {
  const { backend, toast } = useUI();
  const form = useRef(null);
  const [live, setLive] = useState(() => ({ ...s }));
  const [here, setHere] = useState("about");

  // One read of the form after any change, which keeps the rail, the costs and the
  // preview from each tracking the same fields separately.
  const read = () => {
    const f = form.current;
    if (!f) return;
    const get = (n) => (f.querySelector(`[name="${n}"]`) || {}).value || "";
    setLive((was) => ({
      ...was,
      title: get("title"), field: get("field"), country: get("country"),
      format: get("format"), duration: get("duration"), criteria: get("criteria"),
      description: get("description"), cover: get("cover"), closesAt: get("closesAt"),
      groupId: get("groupId"),
      participantsWanted: get("participantsWanted"), rewardEach: get("rewardEach"),
      eligibilityStart: get("eligibilityStart"), eligibilityEnd: get("eligibilityEnd"),
      experimentStart: get("experimentStart"), experimentEnd: get("experimentEnd"),
      validationEnd: get("validationEnd"), endDate: get("endDate"),
    }));
  };
  useEffect(read, []);

  // Which section is being worked on. Watched rather than clicked, so the rail is
  // right whether you used it or just scrolled.
  useEffect(() => {
    const parts = STUDY_PARTS.map((p) => document.getElementById(`part-${p.id}`)).filter(Boolean);
    if (!parts.length) return;
    const pick = () => {
      let on = parts[0];
      for (const el of parts) if (el.getBoundingClientRect().top <= 150) on = el;
      setHere(on.id.replace("part-", ""));
    };
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        pick();
      });
    };
    pick();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  const done = (p) => p.needs.length > 0 && p.needs.every((n) => String(live[n] ?? "").trim() !== "");
  const left = STUDY_PARTS.filter((p) => p.needs.length && !done(p)).length;

  /** A workable run of dates from the closing date, for anyone who would rather not
      pick six in a row. Nothing is imposed: it fills the empty boxes and stops. */
  const suggest = () => {
    const f = form.current;
    const from = f.querySelector('[name="closesAt"]').value;
    if (!from) return toast("Pick the closing date first and I'll work the rest out from it.");
    const day = (n) => new Date(new Date(from).getTime() + n * DAY_MS).toISOString().slice(0, 10);
    const runs = { eligibilityStart: 1, eligibilityEnd: 5, experimentStart: 7, experimentEnd: 28, validationEnd: 35, endDate: 42 };
    let put = 0;
    for (const [name, days] of Object.entries(runs)) {
      const el = f.querySelector(`[name="${name}"]`);
      if (!el || el.value || el.disabled) continue;
      el.value = day(days);
      put++;
    }
    read();
    toast(put ? `Filled ${put} ${put === 1 ? "date" : "dates"} — change any of them.` : "Those dates are already set.");
  };

  return (
    <div className="editor">
      <a className="back" href={back}>
        &larr; {existing ? existing.title : "Studies"}
      </a>

      <div className="sed">
        {/* The rail: what is done, what is left, and the card being built. */}
        <aside className="sed-rail">
          <ol className="sed-steps">
            {STUDY_PARTS.map((p) => (
              <li key={p.id} className="sed-step" data-on={here === p.id ? "1" : undefined} data-done={done(p) ? "1" : undefined}>
                <a
                  href={`#part-${p.id}`}
                  onClick={(ev) => {
                    ev.preventDefault();
                    document.getElementById(`part-${p.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }}
                >
                  <span className="sed-tick" aria-hidden="true">
                    <svg viewBox="0 0 16 16" fill="none">
                      <path d="M3.5 8.5l3 3 6-7" pathLength="1" />
                    </svg>
                  </span>
                  <span className="sed-step-t">{p.n}</span>
                  <span className="sed-step-h">{p.hint}</span>
                </a>
              </li>
            ))}
          </ol>
          <p className="sed-left">
            {left === 0 ? "Everything needed is filled in." : `${left} ${left === 1 ? "section" : "sections"} still to fill in.`}
          </p>

          {/* What a participant will see. Built from the answers as they are typed,
              which answers the question a form cannot: what does this look like? */}
          <div className="sed-peek">
            <h2>How it will look</h2>
            <div className="sed-peek-in" aria-hidden="true">
              <StudyCard
                study={{
                  ...live,
                  id: existing?.id || "preview",
                  researcherName: me.name,
                  institution: me.institution,
                  title: live.title || "Your study title",
                  description: live.description || "What a participant actually does, in a sentence or two.",
                  participantsWanted: Number(live.participantsWanted) || 0,
                  rewardEach: Number(live.rewardEach) || 0,
                }}
              />
            </div>
          </div>
        </aside>

        <div className="sed-main">
          <h1>{existing ? "Edit study" : "Post a new study"}</h1>
          <p className="soft lead">
            Posted as {[me.name, me.institution].filter(Boolean).join(", ")}. Fields marked * are required.
          </p>

          <Form
            onSubmit={async (d) => {
              // The screening fields are flat in the form, as form fields have to be.
              // They travel as one object, which is how the study holds them.
              const { ageMin, ageMax, countries, languages, employment, education, sex, ...rest } = d;
              const saved = await backend.saveStudy(
                { ...rest, eligibility: { ageMin, ageMax, countries, languages, employment, education, sex } },
                existing?.id
              );
              toast(existing ? "Study saved." : "Study published.");
              navigate(`#/studies/${encodeURIComponent(saved?.id || existing?.id || "")}`);
            }}
          >
            <div ref={form} onInput={read} onChange={read}>
              <Part id="about" n="The study" lede="What it is, and where it sits in the directory.">
                <Field label="Study title" required>
                  <input name="title" required maxLength="160" defaultValue={s.title || ""} autoFocus />
                </Field>
                <div className="row2">
                  <ChoiceField label="Field" name="field" options={FIELDS} required defaultValue={s.field} />
                  <CountryField required defaultValue={s.country} />
                </div>
                <CoverSearch
                  defaultValue={s.cover || ""}
                  field={s.field || ""}
                  hint={<div className="counter" style={{ textAlign: "left" }}>Optional. This is the first thing a participant sees in the list.</div>}
                />
                <GroupSearch
                  groups={mine}
                  defaultValue={s.groupId || ""}
                  hint={<div className="counter" style={{ textAlign: "left" }}>Optional. Leave it empty if the study isn't run by one of your groups.</div>}
                />
              </Part>

              <Part id="involved" n="What's involved" lede="What a participant actually does, and how long it takes.">
                <Field label="What's involved" required>
                  <textarea name="description" rows="4" required maxLength="2000" defaultValue={s.description || ""} />
                </Field>
                <div className="row2">
                  <Field label="Format">
                    <select name="format" defaultValue={s.format || "Online"}>
                      {FORMATS.map((f) => (
                        <option key={f}>{f}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Time needed">
                    <input name="duration" maxLength="120" defaultValue={s.duration || ""} placeholder="e.g. 30 min survey" />
                  </Field>
                </div>
                <Field label="Who can take part" required>
                  <input name="criteria" required maxLength="400" defaultValue={s.criteria || ""} placeholder="e.g. 18+, living in the UK" />
                </Field>
              </Part>

              <Part
                id="places"
                n="Places and reward"
                lede={
                  locked
                    ? "The reward is fixed once a study is posted, because people applied on the strength of it. You can open more places whenever you like — nothing is charged for a place until somebody takes it."
                    : "You're charged as people take part, not up front. Say how many you want and what each is paid."
                }
              >
                <div className="row2">
                  <Field label="Places" required>
                    <input
                      name="participantsWanted"
                      type="number"
                      required
                      min="1"
                      max="10000"
                      step="1"
                      inputMode="numeric"
                      defaultValue={s.participantsWanted ?? ""}
                      placeholder="e.g. 20"
                    />
                  </Field>
                  <Field label="Reward for each participant (£)" required>
                    <input
                      name="rewardEach"
                      type="number"
                      required
                      min="0.01"
                      max="100000"
                      step="0.01"
                      inputMode="decimal"
                      defaultValue={s.rewardEach ?? ""}
                      placeholder="e.g. 20"
                      // readOnly rather than disabled: a disabled field is left out of
                      // the form entirely, and the reward would go missing from the save.
                      readOnly={locked}
                      aria-describedby={locked ? "reward-fixed" : undefined}
                    />
                  </Field>
                </div>
                {locked && (
                  <p className="small soft" id="reward-fixed" style={{ margin: "-4px 0 0" }}>
                    The reward can't change — people applied on the strength of it.
                  </p>
                )}
                <CostPreview participantsWanted={live.participantsWanted} rewardEach={locked ? s.rewardEach : live.rewardEach} />
              </Part>

              <Part
                id="who"
                n="Who can take part"
                lede="Optional, and anything left empty is not screened on. What you do set is enforced: someone who doesn't match can't apply, and is told which criterion they missed. Someone who hasn't filled that in on their profile can't apply either, so the more you screen on, the smaller the pool."
              >
                <div className="row2">
                  <Field label="Youngest age">
                    <input name="ageMin" type="number" min="16" max="120" defaultValue={e.ageMin ?? ""} placeholder="Any" />
                  </Field>
                  <Field label="Oldest age">
                    <input name="ageMax" type="number" min="16" max="120" defaultValue={e.ageMax ?? ""} placeholder="Any" />
                  </Field>
                </div>
                <MultiPick
                  label="Countries"
                  name="countries"
                  options={COUNTRY_NAMES}
                  search
                  placeholder="Type to search, or leave empty for anywhere"
                  defaultValue={e.countries}
                  hint={<div className="counter" style={{ textAlign: "left" }}>Leave empty to take part from anywhere.</div>}
                />
                <MultiPick
                  label="Languages"
                  name="languages"
                  options={LANGUAGES}
                  search
                  placeholder="Type to search, e.g. English"
                  defaultValue={e.languages}
                  hint={<div className="counter" style={{ textAlign: "left" }}>Any one of these is enough.</div>}
                />
                <div className="row2">
                  <MultiPick label="Employment" name="employment" options={EMPLOYMENT} defaultValue={e.employment} />
                  <MultiPick label="Highest qualification" name="education" options={EDUCATION} defaultValue={e.education} />
                </div>
                <MultiPick
                  label="Sex"
                  name="sex"
                  options={SEX.filter((o) => o !== "Prefer not to say")}
                  defaultValue={e.sex}
                  hint={
                    <div className="counter" style={{ textAlign: "left" }}>
                      Only set this if the study genuinely needs a balanced or single-sex sample. People who
                      chose not to say can't be matched on it, so setting it leaves them out.
                    </div>
                  }
                />
                <ReachPreview participantsWanted={live.participantsWanted} />
              </Part>

              <Part
                id="when"
                n="Timeline"
                lede="Six dates, in order. Participants plan around them, so the last two are fixed once the study is posted."
                aside={
                  !locked && (
                    <button type="button" className="btn sed-suggest" onClick={suggest}>
                      Work the rest out for me
                    </button>
                  )
                }
              >
                <Field label="Applications close on" required>
                  <input name="closesAt" type="date" required min={today()} max={maxDate} defaultValue={s.closesAt || ""} />
                </Field>
                <ol className="sed-when">
                  <TimeStep n="1" t="Eligibility" blurb="You check who fits and confirm them.">
                    <DatePair a="eligibilityStart" b="eligibilityEnd" s={s} maxDate={maxDate} />
                  </TimeStep>
                  <TimeStep n="2" t="Experiment" blurb="They take part. From the day somebody starts, their reward is held and cannot be taken back.">
                    <DatePair a="experimentStart" b="experimentEnd" s={s} maxDate={maxDate} />
                  </TimeStep>
                  <TimeStep n="3" t="Validation" blurb="You check the submissions, then mark each one complete." fixed={locked}>
                    {locked ? (
                      <LockedDate label="Validation complete by" name="validationEnd" value={s.validationEnd} />
                    ) : (
                      <Field label="Validation complete by" required>
                        <input name="validationEnd" type="date" required min={today()} max={maxDate} defaultValue={s.validationEnd || ""} />
                      </Field>
                    )}
                  </TimeStep>
                  <TimeStep n="4" t="Done" blurb="The study closes and the rewards are paid." fixed={locked}>
                    {locked ? (
                      <LockedDate label="Study ends on" name="endDate" value={s.endDate} />
                    ) : (
                      <Field label="Study ends on" required>
                        <input name="endDate" type="date" required min={today()} max={maxDate} defaultValue={s.endDate || ""} />
                      </Field>
                    )}
                  </TimeStep>
                </ol>
              </Part>
            </div>

            <div className="actions sed-actions">
              <SubmitButton className="btn btn-solid">{existing ? "Save changes" : "Publish study"}</SubmitButton>
              <a className="btn" href={back}>
                Cancel
              </a>
              {existing && (
                <button type="button" className="btn btn-danger" style={{ marginLeft: "auto" }} onClick={() => onDelete(existing)}>
                  Remove study
                </button>
              )}
            </div>
          </Form>
        </div>
      </div>
    </div>
  );
}

/** One named section of the form, which the rail points at. */
function Part({ id, n, lede, aside, children }) {
  return (
    <section className="sed-part" id={`part-${id}`}>
      <div className="sed-head">
        <h2>{n}</h2>
        {aside}
      </div>
      {lede && <p className="sed-lede">{lede}</p>}
      <div className="stack">{children}</div>
    </section>
  );
}

/** One phase of the timeline, numbered so the order is the point. */
function TimeStep({ n, t, blurb, fixed, children }) {
  return (
    <li className="sed-when-step" data-fixed={fixed ? "1" : undefined}>
      <span className="sed-when-n" aria-hidden="true">
        {n}
      </span>
      <div className="sed-when-body">
        <h3>{t}</h3>
        <p>{blurb}</p>
        {children}
      </div>
    </li>
  );
}

const DatePair = ({ a, b, s, maxDate }) => (
  <div className="row2">
    <Field label="Starts" required>
      <input name={a} type="date" required min={today()} max={maxDate} defaultValue={s[a] || ""} />
    </Field>
    <Field label="Ends" required>
      <input name={b} type="date" required min={today()} max={maxDate} defaultValue={s[b] || ""} />
    </Field>
  </div>
);


/* ================= manage one study ================= */
// The researcher's view of a study they posted: its money, who has applied, and the controls to change it.
export function ManageStudy({ route, onEditStudy, onDeleteStudy, onRate }) {
  const { backend, toast } = useUI();
  const me = AUTH.researcher;
  const study = byId("studies", route.id);
  const mine = !!study && !!me && study.researcherId === me.id;
  const [apps, setApps] = useState(null);
  const [appsError, setAppsError] = useState("");

  useEffect(() => {
    let live = true;
    setApps(null);
    setAppsError("");
    if (!mine) return;
    backend
      .applicants(study.id)
      .then((a) => live && setApps(a))
      .catch((e) => live && setAppsError(e.message));
    return () => {
      live = false;
    };
  }, [mine, study?.id, backend, S.applications.length, S.appsVersion]);

  if (!AUTH.user)
    return (
      <div className="wrap">
        <SignInPrompt title="Manage a study" text="Researchers sign in here to manage the studies they have posted." />
      </div>
    );
  if (!mine)
    return (
      <div className="wrap">
        <div className="intro">
          <div>
            <h1>Study not found</h1>
            <p className="soft">This study doesn't exist, or it was posted by another researcher.</p>
          </div>
        </div>
        <div className="empty" style={{ padding: 30 }}>
          <a className="btn btn-blue" href="#/studies">
            Back to studies
          </a>
        </div>
      </div>
    );

  // Participants can be rated once the study has closed.
  const closed = !isOpen(study);
  const split = feeBreakdown(study.budget, study.participantsWanted, study.rewardEach);
  const live = (apps || []).filter((a) => a.status !== "withdrawn");
  const wanted = Number(study.participantsWanted) || 0;
  const filled = Math.min(live.length, wanted);
  const committed = (Number(study.rewardEach) || 0) * filled;
  const refundable = Math.max(0, split.allocated - committed);

  // Approve moves the participant to the next stage. Not eligible withdraws them.
  async function moveApplicant(a, action) {
    try {
      if (action === "advance") {
        await backend.advance(a.id);
        toast(`${a.name} moved to ${APP_STAGES[Math.min((a.stage ?? 0) + 1, APP_STAGES.length - 1)]}`);
      } else {
        if (!window.confirm(`Withdraw ${a.name} as not eligible? They won't go on to the study.`)) return;
        await backend.reject(a.id);
        toast(`${a.name} was withdrawn as not eligible`);
      }
    } catch (e) {
      toast(e.message);
    }
  }
  async function exportCSV() {
    const s = study;
    let list;
    try {
      list = await backend.applicants(s.id);
    } catch (e) {
      return toast(e.message);
    }
    const rows = [["Name", "Email", "Age", "Country", "Notes", "Applied", "Status"], ...list.map((a) => [a.name, a.email, a.age, a.country, a.notes, a.date, a.status || "active"])];
    const csv = rows.map((r) => r.map((x) => `"${String(x ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const filename = `${s.title.replace(/[^\w]+/g, "-").toLowerCase()}-applicants.csv`;
    if (backend.kind === "claude") {
      let dl = null;
      try {
        dl = await window.claude.use("downloads");
      } catch (e) {}
      if (dl) {
        try {
          await dl.save({ filename, data: csv });
        } catch (e) {
          if (e?.code !== "declined") toast("The file couldn't be saved here.");
        }
        return;
      }
    }
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="wrap">
      <div className="intro">
        <div>
          <a className="small" href="#/studies">
            &larr; All studies
          </a>
          <h1>{study.title}</h1>
          <p className="soft">
            Posted {fmtDate(study.postedAt)}, {plural(appCount(study.id), "applicant", "applicants")}
          </p>
          <div className="badges" style={{ marginTop: 6 }}>
            <DeadlinePill study={study} />
            {closed ? (
              <span className="unverified">Closed to new applicants</span>
            ) : !isVisible(study) ? (
              <span className="unverified">Hidden from participants until you verify</span>
            ) : null}
          </div>
        </div>
        <div className="btns" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn btn-blue" onClick={() => onEditStudy(study)}>
            Edit
          </button>
          <button className="btn btn-danger" onClick={() => onDeleteStudy(study)}>
            Remove
          </button>
        </div>
      </div>

      <section className="dash-sec">
        <div className="intro">
          <div>
            <h2>What this study costs</h2>
            <p className="soft small">
              Charged as each place is taken. Nothing is owed for places nobody takes.
            </p>
          </div>
        </div>
        <div className="cost">
          <div className="cost-row">
            <span>Study budget</span>
            <b>{gbp(split.budget)}</b>
          </div>
          <div className="cost-row">
            <span>Platform fee ({FEE_PERCENT})</span>
            <b>&minus;{gbp(split.fee)}</b>
          </div>
          <div className="cost-row sum">
            <span>
              Rewards for {wanted} {wanted === 1 ? "participant" : "participants"} &times; {gbp(study.rewardEach)}
            </span>
            <b>{gbp(split.allocated)}</b>
          </div>
          <div className="cost-row">
            <span>
              Places filled, {filled} of {wanted}
            </span>
            <b>{gbp(committed)}</b>
          </div>
          <div className="cost-row sum">
            <span>Refunded if the rest go unfilled</span>
            <b>{gbp(refundable)}</b>
          </div>
        </div>
      </section>

      <section className="dash-sec">
        <div className="dashbar">
          <strong>Applicants</strong>
          <button className="btn" style={{ marginLeft: "auto" }} onClick={exportCSV} disabled={!apps?.length}>
            <Icon.down /> Export CSV
          </button>
        </div>
        <div id="applicants">
          {appsError ? (
            <div className="empty" style={{ padding: 30 }}>
              <div>{appsError}</div>
            </div>
          ) : apps === null ? (
            <div className="loading" style={{ padding: 30 }}>
              Loading applicants…
            </div>
          ) : (
            <div className="tablewrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Age</th>
                    <th>Country</th>
                    <th>Notes</th>
                    <th>Applied</th>
                    <th>Track record</th>
                    <th>Status</th>
                    <th>Progress</th>
                    <th>Rating</th>
                  </tr>
                </thead>
                <tbody>
                  {apps.length ? (
                    apps.map((a) => (
                      <tr key={a.id}>
                        <td>{a.name}</td>
                        <td>{a.email}</td>
                        <td>{a.age}</td>
                        <td>{a.country}</td>
                        <td style={{ maxWidth: 260 }}>{a.notes}</td>
                        <td style={{ whiteSpace: "nowrap" }}>{fmtDate(a.date)}</td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {a.ratingSummary?.count ? (
                            `★ ${a.ratingSummary.average} (${plural(a.ratingSummary.count, "rating", "ratings")})`
                          ) : (
                            <span className="soft">No ratings yet</span>
                          )}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {a.status === "withdrawn" ? (
                            <span className="unverified">
                              {a.withdrawReason === "eligibility" ? "Not eligible" : "Withdrew"} {fmtDate(a.withdrawnAt)}
                            </span>
                          ) : (
                            APP_STAGES[a.stage ?? 0]
                          )}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {a.status !== "withdrawn" && (a.stage ?? 0) < APP_STAGES.length - 1 && (
                            <button className="link small" onClick={() => moveApplicant(a, "advance")}>
                              Approve: {APP_STAGES[(a.stage ?? 0) + 1]}
                            </button>
                          )}
                          {a.status !== "withdrawn" && (a.stage ?? 0) <= 1 && (
                            <button className="link small" style={{ marginLeft: 12 }} onClick={() => moveApplicant(a, "reject")}>
                              Not eligible
                            </button>
                          )}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {closed && a.status !== "withdrawn" && onRate && (
                            <button className="link small" onClick={() => onRate(a, study)}>
                              {a.rating ? `★ ${a.rating.stars}. Edit` : "Rate"}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan="10" className="soft" style={{ textAlign: "center", padding: 36 }}>
                        No applications yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

/* ================= profile editor ================= */
/**
 * Paste a DOI, get a filled-in publication.
 *
 * The row is added already filled and still editable, so a lookup is a starting point
 * rather than something you have to accept. Everything can still be typed by hand:
 * Crossref does not have every paper, and a book chapter or a preprint may not be there
 * at all.
 */
// The server caps the short bio at this many words; the form says so as you type.
const BIO_MAX = 300;
const countWords = (t) => String(t || "").split(/\s+/).filter(Boolean).length;

/** "Mehta, R.; Rhea Patel" -> ["Mehta, R.", "Rhea Patel"]. Semicolons, because names hold commas. */
export const splitNames = (s) =>
  String(s || "")
    .split(/[;\n]+/)
    .map((x) => x.trim())
    .filter(Boolean);
/** Every name a profile publishes under, as the form currently stands. */
export const akaList = (aka, name) => [String(name || "").trim(), ...splitNames(aka)].filter(Boolean);

function DoiAdd({ onAdd, known, names }) {
  const { backend } = useUI();
  const [doi, setDoi] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const go = async () => {
    setErr("");
    const already = known.includes(cleanDoi(doi));
    if (already) return setErr("That DOI is already in your list.");
    setBusy(true);
    try {
      const row = await backend.lookupDoi(doi);
      // The same check the server runs, against the name in the form rather than the one
      // on file: a profile being set up for the first time has nothing on file yet.
      if ((names || []).length && (row.authorNames || []).length && !listsAuthor(names, row.authorNames)) {
        setErr(wrongAuthorMessage(names[0], row.authorNames));
        return;
      }
      onAdd(row);
      setDoi("");
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="doi-add">
      <Field label="Add by DOI">
        <div className="doi-row">
          <input
            value={doi}
            maxLength="200"
            placeholder="10.1038/s41586-020-2649-2"
            onChange={(e) => {
              setDoi(e.target.value);
              setErr("");
            }}
            // Enter would submit the whole profile form, which is not what this is for.
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (doi.trim() && !busy) go();
              }
            }}
          />
          <button type="button" className="btn btn-blue" onClick={go} disabled={busy || !doi.trim()}>
            {busy ? "Looking up…" : "Look up"}
          </button>
        </div>
      </Field>
      {err ? (
        <p className="small doi-err">{err}</p>
      ) : (
        <p className="small soft">A DOI link works too — paste the whole doi.org address if that's easier.</p>
      )}
    </div>
  );
}

/**
 * The card a researcher's places are charged against.
 *
 * Note for anyone editing this: the panel sits inside the profile editor's own form,
 * and a form cannot contain another. The card fields are laid out with plain divs and
 * type="button" for that reason. Wrapping them in a <form> makes the browser treat
 * "Save card" as a submit of the profile instead — the profile saves, the panel
 * re-renders, and the half-entered card disappears.
 *
 * Nothing is taken when a study is posted. A place costs money the moment somebody
 * starts the experiment, and that is when this card is charged — so a study that
 * recruits two people out of twenty pays for two. The card is kept at Stripe; the
 * site only ever learns the last four digits.
 */
function PaymentCard() {
  const { backend, toast } = useUI();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  // Where Stripe's own card fields go once the person asks for them.
  const [form, setForm] = useState(null);
  const mount = useRef(null);
  const elements = useRef(null);
  const stripe = useRef(null);

  // Stripe draws the fields inside its own frame, so it needs telling what the page
  // looks like — otherwise the card sits in a white box on a dark page.
  const stripeLook = () => {
    const css = getComputedStyle(document.body);
    const pick = (n, fallback) => (css.getPropertyValue(n) || "").trim() || fallback;
    return {
      theme: document.documentElement.classList.contains("dark") ? "night" : "stripe",
      variables: {
        colorPrimary: pick("--blue", "#4C6FFF"),
        colorBackground: pick("--paper-2", "#141B2C"),
        colorText: pick("--ink", "#E7EAF3"),
        fontFamily: pick("--sans", "system-ui, sans-serif"),
        borderRadius: "10px",
      },
    };
  };

  // Put Stripe's fields on the page once there is a secret to attach them to.
  useEffect(() => {
    if (!form || !mount.current) return;
    let alive = true;
    (async () => {
      try {
        const sdk = await loadStripe(form.publishableKey);
        if (!alive) return;
        stripe.current = sdk;
        elements.current = sdk.elements({ clientSecret: form.clientSecret, appearance: stripeLook() });
        // "auto" rather than a fixed layout: which methods appear is a Dashboard
        // setting now, so the number of them can change without touching this code,
        // and Stripe picks tabs or an accordion to suit however many there are.
        elements.current.create("payment", { layout: "auto" }).mount(mount.current);
      } catch (e) {
        if (alive) {
          toast(e.message);
          setForm(null);
        }
      }
    })();
    return () => {
      alive = false;
      elements.current = null;
    };
  }, [form]);

  const look = async () => {
    try {
      setState(await backend.billing());
    } catch {
      setState({ unavailable: true });
    }
  };
  useEffect(() => {
    look();
  }, []);

  if (!state || state.unavailable) return null;

  const act = async (fn, said) => {
    setBusy(true);
    try {
      await fn();
      toast(said);
      await look();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  };

  // Ask the server for a secret, then show Stripe's fields. Nothing is saved yet.
  const startCard = async () => {
    setBusy(true);
    try {
      const r = await backend.addCard();
      if (r.stub) {
        toast("Card saved.");
        await look();
      } else if (r.clientSecret) {
        setForm({ clientSecret: r.clientSecret, publishableKey: r.publishableKey || state.publishableKey });
      } else {
        toast("Couldn't start adding a card. Try again in a moment.");
      }
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  };

  // Hand the card to Stripe. It never reaches this site, so all that comes back is
  // whether it worked.
  const saveCard = async () => {
    if (!stripe.current || !elements.current) return;
    setBusy(true);
    try {
      const { error } = await stripe.current.confirmSetup({
        elements: elements.current,
        redirect: "if_required",
      });
      // Stripe's own wording is more precise than anything written here, and it is
      // what the person can act on: a wrong number, an expired card, a bank refusing.
      if (error) return void toast(error.message || "That card couldn't be saved.");
      await backend.confirmCard();
      setForm(null);
      toast("Card saved.");
      await look();
    } catch (err) {
      toast(err.message || "That card couldn't be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="acct-panel">
      <h2>Payment card</h2>
      {form ? (
        <div className="pay-form">
          <p className="small soft">
            Your card goes straight to Stripe — it doesn't pass through HumAIn Labs, and we only ever see the last
            four digits.
          </p>
          <div className="pay-fields" ref={mount} />
          <div className="actions">
            <button type="button" className="btn btn-solid" disabled={busy} onClick={saveCard}>
              {busy ? "Saving…" : "Save card"}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setForm(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : !state.billing ? (
        <p className="small soft">{state.why || "Card payments aren't switched on yet. You can post studies and recruit; nothing is charged."}</p>
      ) : state.saved ? (
        <>
          <p className="acct-have">
            <span className="acct-brand">{state.brand}</span> ending <strong>{state.last4}</strong>
            {state.expires ? <span className="soft"> · expires {state.expires}</span> : null}
          </p>
          <p className="small soft">
            Charged {state.feePercent ? `the reward plus ${state.feePercent}` : "per place"} each time a participant
            starts your study. Never before.
          </p>
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={startCard}>
              Replace card
            </button>
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => act(() => backend.removeCard(), "Card removed.")}>
              Remove card
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="small soft">
            You'll need a card before anyone can start your study. It's charged for one place at a time, as each
            person starts — never up front, and nothing at all if nobody takes part.
          </p>
          <button type="button" className="btn btn-solid" disabled={busy} onClick={startCard}>
            {busy ? "Just a moment…" : "Add a card"}
          </button>
        </>
      )}
    </div>
  );
}

/**
 * Taking a copy of everything the site holds about you, which UK GDPR gives
 * everyone the right to do. The file is built by the server and saved straight to
 * disk, so nothing has to be read on screen to be useful.
 */
function DataExport() {
  const { backend, toast } = useUI();
  const [busy, setBusy] = useState(false);

  const download = async () => {
    setBusy(true);
    try {
      const data = await backend.exportMyData();
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `humain-labs-my-data-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast("Your data has been downloaded.");
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="acct-panel">
      <h2>Your data</h2>
      <p className="small soft">
        A copy of everything we hold about you — your profile, your studies and the applications to them — as a
        JSON file.
      </p>
      <button type="button" className="btn" disabled={busy} onClick={download}>
        {busy ? "Preparing…" : "Download my data"}
      </button>
    </div>
  );
}

export function ProfileEditor({ onVerify, onScholar, onRor, onDelete }) {
  const { backend, toast } = useUI();
  const [handleAuto, setHandleAuto] = useState(!AUTH.researcher?.handle);
  const [handle, setHandle] = useState(AUTH.researcher?.handle || "");
  const [inst, setInst] = useState({ name: AUTH.researcher?.institution || "", ror: AUTH.researcher?.ror || "" });
  const r0 = AUTH.researcher;
  // Paths, not a comma list. A profile saved before this change holds plain strings,
  // which read as one-step paths.
  const [interests, setInterests] = useState(() =>
    (r0?.interests || []).map((x) => (Array.isArray(x) ? [...x] : [x])).filter((x) => x.length)
  );
  const [discipline, setDiscipline] = useState(r0?.discipline || "");
  const [bioWords, setBioWords] = useState(() => countWords(r0?.bio || ""));
  const [visibility, setVisibility] = useState(r0?.visibility || "private");
  const [pubs, setPubs] = useState(() => (r0?.publications || []).map((x) => ({ ...x, authorNames: x.authorNames?.length ? [...x.authorNames] : namesFromHarvard(x.authors) })));
  const [highlights, setHighlights] = useState(() => (r0?.highlights || []).map((x) => ({ ...x })));
  const [academic, setAcademic] = useState(() => (r0?.academicRoles || []).map((x) => ({ ...x })));
  const [research, setResearch] = useState(() => (r0?.researchRoles || []).map((x) => ({ ...x })));
  const [memberships, setMemberships] = useState(() => (r0?.memberships || []).map((x) => ({ ...x })));
  const [schedule, setSchedule] = useState(() => (r0?.schedule || []).map((x) => ({ ...x })));
  const [supervising, setSupervising] = useState(() => (r0?.supervising || []).map((x) => ({ ...x })));
  const [sup, setSup] = useState("");
  // The name as it is being typed, and any others their papers carry: between them they
  // decide which publications this profile is allowed to claim.
  const [fullName, setFullName] = useState(
    r0?.name || AUTH.user?.displayName || (AUTH.user?.name && !/@/.test(AUTH.user.name) ? AUTH.user.name : "")
  );
  const [aka, setAka] = useState((r0?.alsoKnownAs || []).join("; "));
  const yr = new Date().getFullYear();
  // Opening this form is the clearest statement there is that the account is heading for a
  // researcher profile, so the menu switches sides from here rather than once it is saved.
  useEffect(() => {
    if (AUTH.user && !AUTH.researcher) setIntent("researcher");
  }, []);
  if (!AUTH.user)
    return (
      <div className="wrap">
        <SignInPrompt title="Your researcher profile" text="Sign in to create or edit your researcher profile." />
      </div>
    );
  const p = AUTH.researcher || {
    // The name they gave when they registered, not the address they signed in with.
    name: AUTH.user.displayName || (AUTH.user.name && !/@/.test(AUTH.user.name) ? AUTH.user.name : ""),
    email: AUTH.user.email || "",
  };
  const isNew = !AUTH.researcher;
  return (
    <div className="wrap">
      <div className="editor">
        <a className="back" href="#/profile">
          ← Researcher area
        </a>
        <h1 style={{ marginTop: 14 }}>{isNew ? "Set up your researcher profile" : "Edit your profile"}</h1>
        <p className="soft lead">This is what appears in the researcher directory and on the groups you belong to. Fields marked * are required.</p>
        {!isNew && <IdCheckPanel returnTo="#/profile/edit" />}
        <Form
          id="profile-form"
          onSubmit={async (d) => {
            await backend.saveProfile({
              name: d.name,
              alsoKnownAs: splitNames(aka),
              handle: d.handle.replace(/^@/, ""),
              position: d.position,
              institution: inst.name,
              ror: inst.ror,
              department: d.department,
              country: d.country,
              field: d.field,
              email: d.email,
              linkedin: d.linkedin,
              scholar: d.scholar,
              orcid: (d.orcid || "").replace(/^https?:\/\/orcid\.org\//i, ""),
              bio: d.bio,
              discipline,
              visibility,
              interests: interests.map((path) => path.map((x) => x.trim()).filter(Boolean)).filter((path) => path.length),
              // Only the DOI: the server fetches the paper from Crossref, so nothing the
              // browser believes about a publication can reach the record.
              publications: pubs.map((x) => ({ doi: x.doi })).filter((x) => x.doi),
              highlights: highlights.map((x) => ({ title: x.title, detail: x.detail || "", year: x.year ? Number(x.year) : null })),
              academicRoles: academic.map((x) => ({ title: x.title, org: x.org || "", from: x.from ? Number(x.from) : null, to: x.to ? Number(x.to) : null })),
              researchRoles: research.map((x) => ({ title: x.title, org: x.org || "", from: x.from ? Number(x.from) : null, to: x.to ? Number(x.to) : null })),
              memberships: memberships.map((x) => ({ body: x.body, grade: x.grade || "", since: x.since ? Number(x.since) : null })),
              schedule: schedule
                .filter((x) => (x.title || "").trim() && x.date)
                .map((x) => ({ title: x.title, type: x.type || "Talk", date: x.date, endDate: x.endDate || "", place: x.place || "", url: x.url || "", detail: x.detail || "" })),
              supervising: supervising.map((x) => ({ researcherId: x.researcherId, role: x.role || "PhD student" })),
            });
            toast(AUTH.researcher ? "Profile saved." : "Profile published.");
            await backend.refreshMe?.();
            const next = sessionStorage.getItem("after-profile");
            sessionStorage.removeItem("after-profile");
            navigate(next || "#/profile");
          }}
        >
          <div className="fsec">
            <h2>About you</h2>
            <p className="hint">Other researchers find you, and add you to groups, by name or @handle.</p>
            <div className="stack">
              {/* Saved on its own, the moment it is chosen: it is not part of the form
                  below, and a photo shouldn't wait on the rest of the profile. */}
              {AUTH.researcher ? (
                <PhotoField researcher={AUTH.researcher} />
              ) : (
                <p className="hint photo-later">You can add a profile photo once this profile is published.</p>
              )}
              <div className="row2">
                <Field label="Full name" required>
                  <input
                    name="name"
                    required
                    maxLength="120"
                    value={fullName}
                    autoComplete="name"
                    placeholder="Dr. Jane Doe"
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (handleAuto) setHandle(makeHandle(e.target.value));
                    }}
                  />
                </Field>
                <Field
                  label="Handle"
                  required
                  hint={<div className="counter" style={{ textAlign: "left" }}>Lowercase letters, numbers and hyphens</div>}
                >
                  <div className="prefix">
                    <b>@</b>
                    <input
                      name="handle"
                      required
                      pattern="[a-z0-9][a-z0-9\-]{1,38}[a-z0-9]"
                      maxLength="40"
                      value={handle}
                      onChange={(e) => {
                        setHandleAuto(false);
                        setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
                      }}
                    />
                  </div>
                </Field>
              </div>
              <ChoiceField label="Position" name="position" options={POSITIONS} required defaultValue={p.position} />
              <Field
                label="Short bio"
                required
                hint={
                  <div className={"counter" + (bioWords > BIO_MAX ? " over" : "")}>
                    {bioWords} / {BIO_MAX} words
                  </div>
                }
              >
                <textarea
                  name="bio"
                  rows="6"
                  required
                  defaultValue={p.bio || ""}
                  onChange={(e) => setBioWords(countWords(e.target.value))}
                  placeholder="What are you working on right now? A couple of paragraphs is plenty."
                />
              </Field>
            </div>
          </div>
          <div className="fsec">
            <h2>Institution</h2>
            <div className="stack">
              <div className="row2">
                <InstitutionField value={inst} onFind={() => onRor(inst.name, (hit) => setInst({ name: hit.name, ror: hit.ror }))} />
                <Field label="Department or school">
                  <input name="department" maxLength="160" defaultValue={p.department || ""} />
                </Field>
              </div>
              <div className="row2">
                <CountryField required defaultValue={p.country} />
                <ChoiceField label="Field of research" name="field" options={FIELDS} required defaultValue={p.field} />
              </div>
              <div className="row2">
                <Field label="Discipline" hint={<div className="counter" style={{ textAlign: "left" }}>Groups you on the leaderboard and roots your interests</div>}>
                  <select value={discipline} onChange={(e) => setDiscipline(e.target.value)}>
                    <option value="">Choose one</option>
                    {DISCIPLINES.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Who can see your profile">
                  <select value={visibility} onChange={(e) => setVisibility(e.target.value)}>
                    <option value="private">Signed-in researchers only</option>
                    <option value="public">Anyone — list it publicly</option>
                  </select>
                </Field>
              </div>
            </div>
          </div>
          <div className="fsec">
            <h2>Contact</h2>
            <div className="stack">
              <div className="row2">
                <Field label="Email" required>
                  <input name="email" type="email" required defaultValue={p.email || ""} />
                </Field>
                <Field label="LinkedIn">
                  <input
                    name="linkedin"
                    type="url"
                    maxLength="500"
                    pattern="https?://([a-z]{2,3}\.)?linkedin\.com/(in|pub)/.+"
                    defaultValue={p.linkedin || ""}
                    placeholder="https://www.linkedin.com/in/your-name"
                  />
                </Field>
              </div>
              <Field label="Google Scholar profile">
                <input name="scholar" type="url" maxLength="500" defaultValue={p.scholar || ""} placeholder="https://scholar.google.com/citations?user=…" />
              </Field>
            </div>
          </div>
          <div className="fsec">
            <h2>Publication stats</h2>
            <p className="hint">
              Your citations, h-index and i10 are worked out from the papers you have listed above: Crossref is asked how often each DOI has been cited,
              and the totals follow from that. Add more papers and the figures grow with them. Google Scholar has no public data feed, so the Scholar link
              above is shown as a link only.
            </p>
            <div className="stack">
              <Field label="ORCID iD">
                <input
                  name="orcid"
                  maxLength="60"
                  pattern="(https?://orcid\.org/)?\d{4}-\d{4}-\d{4}-\d{3}[0-9Xx]"
                  defaultValue={p.orcid || ""}
                  placeholder="0000-0002-1825-0097"
                />
              </Field>
            </div>
            {p.metrics ? (
              <div className="stats-box" style={{ marginTop: 14 }}>
                <PubFigures m={p.metrics} />
                <div>
                  <button type="button" className="btn" onClick={onScholar}>
                    Refresh stats
                  </button>
                </div>
              </div>
            ) : isNew ? (
              <p className="hint" style={{ margin: "12px 0 0" }}>
                Once your profile is published you can pull your stats in.
              </p>
            ) : (
              <button type="button" className="btn btn-blue" style={{ marginTop: 12 }} onClick={onScholar}>
                Refresh my figures
              </button>
            )}
          </div>
          <div className="fsec">
            <h2>Research interests</h2>
            <p className="hint">
              Each one is a path narrowing down from your discipline, drawn as a tree on your profile:{" "}
              <strong>{discipline || "Technology"} → Human–computer interaction → Technostress</strong>. Paths that start the same way
              share a branch.
            </p>
            <Repeater
              rows={interests}
              setRows={setInterests}
              max={24}
              blank={["", ""]}
              noun={["Interest", "No interests added."]}
            >
              {(path, _set, i) => (
                <div className="ipath">
                  <span className="node node-root">{discipline || "Your discipline"}</span>
                  {path.concat("").slice(0, 4).map((step, j) => (
                    <span className="ipath-step" key={j}>
                      <span className="ipath-arrow" aria-hidden="true">→</span>
                      <input
                        aria-label={`Interest ${i + 1}, level ${j + 1}`}
                        maxLength="60"
                        value={step}
                        placeholder={j === 0 ? "Broad area" : "Narrower"}
                        onChange={(e) => {
                          const next = [...path];
                          next[j] = e.target.value;
                          setInterests(interests.map((x, k) => (k === i ? next.filter((v, n) => v || n < next.length - 1) : x)));
                        }}
                      />
                    </span>
                  ))}
                </div>
              )}
            </Repeater>
          </div>

          <div className="fsec">
            <h2>Publications</h2>
            <p className="hint">
              Added by DOI only, and only your own work: the record comes from Crossref, and the paper has to list you among its
              authors. That is what keeps the leaderboard honest, since first authorship is worth points.
            </p>
            <Field
              label="Other names you publish under"
              hint={<div className="counter" style={{ textAlign: "left" }}>Separate them with commas. Leave blank unless your papers carry a different name.</div>}
            >
              <input
                value={aka}
                maxLength="200"
                placeholder="Mehta, R. P.; Rhea Patel"
                onChange={(e) => setAka(e.target.value)}
              />
            </Field>
            <DoiAdd onAdd={(row) => setPubs([row, ...pubs])} known={pubs.map((x) => x.doi).filter(Boolean)} names={akaList(aka, fullName)} />
            {pubs.length ? (
              <ol className="pub-rows">
                {pubs.map((x, i) => (
                  <li key={x.doi || i}>
                    <div className="own-main">
                      <strong>{x.title}</strong>
                      <div className="small soft">{x.authors}</div>
                      <div className="small soft">
                        {x.venue}
                        {x.year ? ` · ${x.year}` : ""}
                        {typeof x.citations === "number" ? ` · ${plural(x.citations, "citation", "citations")}` : ""}
                      </div>
                      <div className="small soft">
                        <code>{x.doi}</code>
                      </div>
                    </div>
                    <button type="button" className="link small" onClick={() => setPubs(pubs.filter((_, j) => j !== i))}>
                      Remove
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="rep-empty">No publications added.</p>
            )}
          </div>

          <div className="fsec">
            <h2>Highlights</h2>
            <p className="hint">Awards, grants, keynotes — anything worth pulling out of the list.</p>
            <Repeater rows={highlights} setRows={setHighlights} max={8} blank={{ title: "", detail: "", year: "" }} noun={["Highlight", "No highlights added."]}>
              {(x, set) => (
                <>
                  <div className="row2">
                    <Field label="What it was" required>
                      <input required maxLength="160" value={x.title || ""} onChange={(e) => set("title", e.target.value)} placeholder="Best paper award, CHI" />
                    </Field>
                    <Field label="Year">
                      <input type="number" min="1900" max={yr + 1} value={x.year || ""} onChange={(e) => set("year", e.target.value)} />
                    </Field>
                  </div>
                  <Field label="A line about it">
                    <input maxLength="400" value={x.detail || ""} onChange={(e) => set("detail", e.target.value)} />
                  </Field>
                </>
              )}
            </Repeater>
          </div>

          <div className="fsec">
            <h2>Schedule</h2>
            <p className="hint">
              Talks, conferences and anything else you'll be at. Upcoming ones are shown on your profile first; past ones stay as a record.
            </p>
            <Repeater
              rows={schedule}
              setRows={setSchedule}
              max={40}
              blank={{ title: "", type: "Talk", date: "", endDate: "", place: "", url: "", detail: "" }}
              noun={["Event", "Nothing in the diary yet."]}
            >
              {(x, set) => (
                <>
                  <div className="row2">
                    <Field label="What it is" required>
                      <input required maxLength="160" value={x.title || ""} onChange={(e) => set("title", e.target.value)} placeholder="CHI 2027" />
                    </Field>
                    <Field label="Kind" required>
                      <select required value={x.type || "Talk"} onChange={(e) => set("type", e.target.value)}>
                        {EVENT_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <div className="row2">
                    <Field label="Date" required>
                      <input type="date" required value={x.date || ""} onChange={(e) => set("date", e.target.value)} />
                    </Field>
                    <Field label="Ends" hint="Only for something that runs over several days.">
                      <input type="date" min={x.date || undefined} value={x.endDate || ""} onChange={(e) => set("endDate", e.target.value)} />
                    </Field>
                  </div>
                  <div className="row2">
                    <Field label="Where">
                      <input maxLength="160" value={x.place || ""} onChange={(e) => set("place", e.target.value)} placeholder="Berlin, or Online" />
                    </Field>
                    <Field label="Link">
                      <input type="url" maxLength="500" value={x.url || ""} onChange={(e) => set("url", e.target.value)} placeholder="https://…" />
                    </Field>
                  </div>
                  <Field label="A line about it">
                    <input maxLength="400" value={x.detail || ""} onChange={(e) => set("detail", e.target.value)} />
                  </Field>
                </>
              )}
            </Repeater>
          </div>

          <div className="fsec">
            <h2>Academic roles</h2>
            <p className="hint">Posts you have held. Leave the end year empty for the one you hold now.</p>
            <Repeater rows={academic} setRows={setAcademic} max={20} blank={{ title: "", org: "", from: "", to: "" }} noun={["Academic role", "No academic roles added."]}>
              {(x, set) => (
                <>
                  <div className="row2">
                    <Field label="Title" required>
                      <input required maxLength="160" value={x.title || ""} onChange={(e) => set("title", e.target.value)} placeholder="Senior lecturer" />
                    </Field>
                    <Field label="Institution">
                      <input maxLength="160" value={x.org || ""} onChange={(e) => set("org", e.target.value)} />
                    </Field>
                  </div>
                  <YearSpan row={x} set={set} year={yr} />
                </>
              )}
            </Repeater>
          </div>

          <div className="fsec">
            <h2>Research roles</h2>
            <p className="hint">Editorial and review work: Editor-in-Chief, Associate Editor, programme committees, grant panels.</p>
            <Repeater rows={research} setRows={setResearch} max={20} blank={{ title: "", org: "", from: "", to: "" }} noun={["Research role", "No research roles added."]}>
              {(x, set) => (
                <>
                  <div className="row2">
                    <Field label="Role" required>
                      <input required maxLength="160" value={x.title || ""} onChange={(e) => set("title", e.target.value)} placeholder="Associate Editor" />
                    </Field>
                    <Field label="Journal or body">
                      <input maxLength="200" value={x.org || ""} onChange={(e) => set("org", e.target.value)} />
                    </Field>
                  </div>
                  <YearSpan row={x} set={set} year={yr} />
                </>
              )}
            </Repeater>
          </div>

          <div className="fsec">
            <h2>Supervision</h2>
            <p className="hint">
              Researchers you supervise. Adding someone asks them first: it appears on their notifications, and shows on both
              pages once they agree. They need a HumAIn Labs profile before you can ask.
            </p>
            <div className="stack">
              {supervising.map((x, i) => {
                const who = byId("researchers", x.researcherId);
                if (!who) return null;
                const state = x.status || "accepted";
                return (
                  <div className="mrow" key={x.researcherId}>
                    <Avatar name={who.name} size={32} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <strong>{who.name}</strong>
                      <div className="small soft">
                        {who.institution}
                        {state !== "accepted" && (
                          <>
                            {" · "}
                            <span className={"sup-state " + state}>{state === "pending" ? "Waiting for them to agree" : "They declined"}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <input
                      aria-label={`What ${who.name} is to you`}
                      maxLength="80"
                      value={x.role || ""}
                      placeholder="PhD student"
                      onChange={(e) => setSupervising(supervising.map((y, j) => (j === i ? { ...y, role: e.target.value } : y)))}
                    />
                    <button type="button" className="link small" onClick={() => setSupervising(supervising.filter((_, j) => j !== i))}>
                      Remove
                    </button>
                  </div>
                );
              })}
              {!supervising.length && <p className="rep-empty">Nobody added yet.</p>}
              <PersonSearch
                label="Add a researcher"
                placeholder="Search by name, institution or @handle"
                exclude={[r0?.id, ...supervising.map((y) => y.researcherId)].filter(Boolean)}
                onPick={(o) => setSupervising([...supervising, { researcherId: o.id, role: "PhD student", status: "pending" }])}
              />
            </div>
          </div>

          <div className="fsec">
            <h2>Professional memberships</h2>
            <Repeater rows={memberships} setRows={setMemberships} max={20} blank={{ body: "", grade: "", since: "" }} noun={["Membership", "No memberships added."]}>
              {(x, set) => (
                <>
                  <Field label="Body" required>
                    <input required maxLength="200" value={x.body || ""} onChange={(e) => set("body", e.target.value)} placeholder="British Psychological Society" />
                  </Field>
                  <div className="row2">
                    <Field label="Grade">
                      <input maxLength="80" value={x.grade || ""} onChange={(e) => set("grade", e.target.value)} placeholder="Fellow" />
                    </Field>
                    <Field label="Member since">
                      <input type="number" min="1900" max={yr + 1} value={x.since || ""} onChange={(e) => set("since", e.target.value)} />
                    </Field>
                  </div>
                </>
              )}
            </Repeater>
          </div>

          <div className="fsec">
            <h2>Verification</h2>
            {isNew ? (
              <p className="hint" style={{ margin: 0 }}>
                Once your profile is published, verify your institution email. That's what puts you on the Researchers page and
                into the leaderboard, and it's needed before you can post a study.
              </p>
            ) : p.verified ? (
              <>
                <div className="badges">
                  <VerifiedBadge v={p.verified} />
                </div>
                <p className="hint" style={{ margin: "10px 0 0" }}>
                  Verified on {fmtDate(p.verified.at)}. Changing your institution removes the badge until you verify again.
                </p>
              </>
            ) : (
              <>
                <p className="hint">
                  This is what puts you on the Researchers page and into the leaderboard, and it's needed before you can post a
                  study. Until it's done your profile isn't listed, whatever its visibility is set to.
                </p>
                <button type="button" className="btn btn-blue" onClick={onVerify}>
                  Verify institution email
                </button>
              </>
            )}
          </div>
          {!isNew && (
            <>
              <PaymentCard />
              <DataExport />
            </>
          )}
          <div className="actions">
            <SubmitButton className="btn btn-solid">{isNew ? "Publish profile" : "Save changes"}</SubmitButton>
            {!isNew && (
              <>
                <span className="spacer" />
                <button type="button" className="btn btn-danger" onClick={onDelete} title="Deletes your profile and signs you out. You can register again afterwards.">
                  Delete profile
                </button>
              </>
            )}
            <a className="btn" href="#/profile">
              Cancel
            </a>
          </div>
        </Form>
        {/* Outside the form above, which is the profile; this one is the account. */}
        {!isNew && <ChangePassword />}
      </div>
    </div>
  );
}

/* ================= group editor ================= */
export function GroupEditor({ route, onRor, onDelete }) {
  const { backend, toast } = useUI();
  const me = AUTH.researcher;
  const editing = route.id !== "new";
  const g = editing ? groupByRef(route.id) : null;

  const [members, setMembers] = useState(() =>
    editing && g ? g.members.map((m) => ({ ...m })) : me ? [{ researcherId: me.id, role: "Group lead", canEdit: true }] : []
  );
  const [pubs, setPubs] = useState(() =>
    editing && g ? (g.publications || []).map((p) => ({ ...p, authorNames: p.authorNames?.length ? [...p.authorNames] : namesFromHarvard(p.authors) })) : []
  );
  const [openings, setOpenings] = useState(() => (editing && g ? (g.openings || []).map((o) => ({ ...o })) : []));
  // Who takes the group on if the lead leaves. One member at most, never the lead.
  const [deputyId, setDeputyId] = useState(() => (editing && g ? g.deputyId || "" : ""));
  const [inst, setInst] = useState({ name: g?.institution || me?.institution || "", ror: g?.ror || "", rorName: g?.rorName || "" });
  const [summaryLen, setSummaryLen] = useState((g?.summary || "").length);
  const [mention, setMention] = useState("");
  const [mentionIdx, setMentionIdx] = useState(0);
  const [mentionOpen, setMentionOpen] = useState(false);
  const formRef = useRef(null);

  if (!AUTH.user)
    return (
      <div className="wrap">
        <SignInPrompt title="Create a research group" text="Sign in to create or edit a research group." />
      </div>
    );
  if (!me) {
    sessionStorage.setItem("after-profile", location.hash);
    return (
      <div className="wrap">
        <div className="intro">
          <div>
            <h1>Create a research group</h1>
            <p className="soft">You need a researcher profile before you can create a group.</p>
          </div>
        </div>
        <SetupPrompt />
      </div>
    );
  }
  if (editing && !g)
    return (
      <div className="wrap">
        <a className="back" href="#/groups">
          ← Research groups
        </a>
        <div className="empty" style={{ marginTop: 16 }}>
          <div>This group isn't listed any more.</div>
        </div>
      </div>
    );
  if (editing && !canEditGroup(g))
    return (
      <div className="wrap">
        <a className="back" href={groupHref(g)}>
          ← {g.name}
        </a>
        <div className="empty" style={{ marginTop: 16 }}>
          <div>Only the group's owner and members with edit access can change this page.</div>
        </div>
      </div>
    );

  // Unverified researchers can look at groups but not create or change them.
  if (!me)
    return (
      <div className="wrap">
        <SignInPrompt title="Research groups" text="Sign in with your researcher account to create or edit a research group." />
      </div>
    );
  if (me && !(me.verified && me.idVerified))
    return (
      <div className="wrap">
        <a className="back" href={editing ? groupHref(g) : "#/profile"}>
          ← {editing ? g.name : "Researcher area"}
        </a>
        <div className="empty" style={{ marginTop: 16 }}>
          <div>View-only mode. Verify your institution email and identity to create or edit research groups.</div>
          <a className="btn btn-blue" href="#/profile">
            Go to your researcher area
          </a>
        </div>
      </div>
    );

  const ownerId = editing ? g.ownerId : me.id;
  const isOwner = ownerId === me.id;
  const isLead = !editing || g.ownerId === me.id || (g.members || []).some((m) => m.researcherId === me.id && /lead/i.test(m.role || ""));
  const v = g || { institution: me.institution, country: me.country, field: me.field, email: me.email };
  const year = new Date().getFullYear();

  const taken = new Set(members.map((m) => m.researcherId));
  const q = mention.replace(/^@+/, "").trim().toLowerCase();
  const hits = S.researchers
    .filter((r) => !taken.has(r.id) && (!q || [r.name, r.handle || "", r.institution].join(" ").toLowerCase().includes(q)))
    .sort((a, b) => ((b.handle || "").startsWith(q) - (a.handle || "").startsWith(q)) || sortName(a.name).localeCompare(sortName(b.name)))
    .slice(0, 7);
  const showMention = mentionOpen && (mention.startsWith("@") || mention.trim().length >= 2);

  function pickMember(id) {
    if (!members.some((m) => m.researcherId === id)) setMembers([...members, { researcherId: id, role: "Member", canEdit: false }]);
    setMention("");
    setMentionIdx(0);
    const r = byId("researchers", id);
    if (r) toast(`${r.name} added. Set their role below.`);
  }
  const setMember = (i, k, val) => setMembers(members.map((m, j) => (j === i ? { ...m, [k]: val } : m)));
  const dropMember = (i) => {
    const gone = members[i];
    setMembers(members.filter((_, j) => j !== i));
    if (gone && gone.researcherId === deputyId) setDeputyId("");
  };
  const setPub = (i, k, val) => setPubs(pubs.map((p, j) => (j === i ? { ...p, [k]: val } : p)));
  const setOpening = (i, k, val) => setOpenings(openings.map((o, j) => (j === i ? { ...o, [k]: val } : o)));

  return (
    <div className="wrap">
      <div className="editor">
        <a className="back" href={editing ? groupHref(g) : "#/profile"}>
          ← {editing ? g.name : "Researcher area"}
        </a>
        <h1 style={{ marginTop: 14 }}>{editing ? "Edit group page" : "Create a research group"}</h1>
        <p className="soft lead">Everything here appears on the group's page. Fields marked * are required.</p>
        <Form
          id="group-form"
          onSubmit={async (d) => {
            const body = {
              name: d.name,
              institution: inst.name,
              ror: inst.ror,
              rorName: inst.rorName,
              country: d.country,
              field: d.field,
              founded: d.founded ? Number(d.founded) : null,
              visibility: d.visibility === "public" ? "public" : "private",
              email: d.email,
              website: d.website,
              summary: d.summary,
              about: d.about,
              focus: uniq((d.focus || "").split(",").map((x) => x.trim())).slice(0, 12),
              grants: d.grants ? Number(d.grants) : 0,
              members: members.map((m) => ({ researcherId: m.researcherId, role: (m.role || "Member").trim(), canEdit: !!m.canEdit })),
              publications: pubs.map((p) => ({
                title: p.title.trim(),
                authorNames: (p.authorNames || []).map((n) => n.trim()).filter(Boolean),
                venue: p.venue.trim(),
                year: Number(p.year),
                url: (p.url || "").trim(),
              })),
              openings: openings.map((o) => ({ type: o.type || "Other", title: o.title.trim(), detail: (o.detail || "").trim(), deadline: o.deadline || "" })),
              deputyId: members.some((m) => m.researcherId === deputyId) && deputyId !== ownerId ? deputyId : "",
            };
            const saved = await backend.saveGroup(body, editing ? g.id : null);
            toast(editing ? "Group page saved." : "Group page published.");
            navigate(groupHref(saved));
          }}
        >
          <div ref={formRef}>
            <div className="fsec">
              <h2>The basics</h2>
              <p className="hint">Shown at the top of the group page and on its card.</p>
              <div className="stack">
                <Field label="Group name" required>
                  <input name="name" required maxLength="140" defaultValue={v.name || ""} placeholder="e.g. Human–AI Interaction Lab" />
                </Field>
                <InstitutionField value={inst} onFind={() => onRor(inst.name, (hit) => setInst({ name: hit.name, ror: hit.ror, rorName: hit.name }))} />
                <div className="row2">
                  <CountryField required defaultValue={v.country} />
                  <ChoiceField label="Field" name="field" options={FIELDS} required defaultValue={v.field} />
                </div>
                <div className="row2">
                  <Field label="Year founded">
                    <input name="founded" type="number" min="1800" max={year} defaultValue={v.founded || ""} />
                  </Field>
                </div>
                <div className="row2">
                  <Field label="Contact email" required>
                    <input name="email" type="email" required defaultValue={v.email || ""} />
                  </Field>
                  <Field label="Website">
                    <input name="website" type="url" defaultValue={v.website || ""} placeholder="https://" />
                  </Field>
                </div>
              </div>
            </div>

            <div className="fsec">
              <h2>Describe the group</h2>
              <div className="stack">
                <Field label="One-line summary" required hint={<div className="counter" id="sum-count">{summaryLen} / 180</div>}>
                  <input
                    name="summary"
                    required
                    maxLength="180"
                    defaultValue={v.summary || ""}
                    placeholder="What the group studies, in one sentence"
                    onChange={(e) => setSummaryLen(e.target.value.length)}
                  />
                </Field>
                <Field label="About the group" required>
                  <textarea name="about" rows="5" required maxLength="3000" defaultValue={v.about || ""} placeholder="What you study, how, and who you work with" />
                </Field>
                <Field label="Research focus">
                  <input
                    name="focus"
                    maxLength="500"
                    defaultValue={(v.focus || []).join(", ")}
                    placeholder="Separate areas with commas, e.g. Trust calibration, Online experiments"
                  />
                </Field>
              </div>
            </div>

            <div className="fsec">
              <h2>Who's in the group</h2>
              <p className="hint">Type @ and start typing a name or handle to add a registered researcher. People need a HumAIn Labs profile before they can be added.</p>
              <p className="hint">
                {isOwner ? (
                  deputyId ? (
                    <>
                      <b>{byId("researchers", deputyId)?.name || "Your second lead"}</b> is the second lead: if you leave HumAIn Labs, the group passes
                      to them. They can edit the page in the meantime.
                    </>
                  ) : (
                    <>
                      No second lead yet. Choose one and the group passes to them if you leave — without one you'd have to delete the group before you
                      could delete your own profile.
                    </>
                  )
                ) : (
                  <>Only the group's lead can choose who stands second.</>
                )}
              </p>
              <div id="member-rows">
                {members.map((m, i) => {
                  const r = byId("researchers", m.researcherId);
                  if (!r) return null;
                  const owner = m.researcherId === ownerId;
                  return (
                    <div className="mrow" key={m.researcherId}>
                      <Avatar name={r.name} size={36} />
                      <div className="who2">
                        <div style={{ fontWeight: 600, fontSize: ".9rem" }}>{r.name}</div>
                        <div className="handle">
                          @{r.handle}, {r.institution}
                        </div>
                      </div>
                      <input
                        className="role"
                        list="roles"
                        value={m.role}
                        onChange={(e) => setMember(i, "role", e.target.value)}
                        aria-label={`Role for ${r.name}`}
                        maxLength="80"
                      />
                      <label className="ce" title={owner || m.researcherId === deputyId ? "The lead and the second lead can always edit" : "Let this person edit the group page"}>
                        <input
                          type="checkbox"
                          checked={!!m.canEdit || owner || m.researcherId === deputyId}
                          disabled={owner || m.researcherId === deputyId}
                          onChange={(e) => setMember(i, "canEdit", e.target.checked)}
                        />{" "}
                        Can edit
                      </label>
                      {/* Succession: one member stands behind the lead. Only the lead decides who. */}
                      <label
                        className="ce"
                        title={
                          owner
                            ? "The lead can't also be the second lead"
                            : isOwner
                              ? `Make ${r.name} second lead. The group passes to them if you leave.`
                              : "Only the group's lead can choose the second lead"
                        }
                      >
                        <input
                          type="radio"
                          name="deputy"
                          checked={m.researcherId === deputyId}
                          disabled={owner || !isOwner}
                          onChange={() => setDeputyId(m.researcherId)}
                        />{" "}
                        2nd lead
                      </label>
                      {owner ? (
                        <span className="small soft" style={{ width: 38, textAlign: "center" }}>
                          Lead
                        </span>
                      ) : (
                        <button type="button" className="btn icon-btn" onClick={() => dropMember(i)} aria-label={`Remove ${r.name}`}>
                          <Icon.x />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="mention">
                <input
                  id="mention"
                  autoComplete="off"
                  placeholder="@ Add a member"
                  role="combobox"
                  aria-expanded={showMention}
                  aria-controls="mention-list"
                  aria-autocomplete="list"
                  aria-label="Add a member with @"
                  aria-activedescendant={showMention && hits.length ? `opt-${mentionIdx}` : undefined}
                  value={mention}
                  onFocus={() => {
                    setMentionOpen(true);
                    if (!mention) setMention("@");
                  }}
                  onBlur={() =>
                    setTimeout(() => {
                      setMentionOpen(false);
                      setMention((m) => (m === "@" ? "" : m));
                    }, 150)
                  }
                  onChange={(e) => {
                    setMention(e.target.value.replace(/^@+/, "@"));
                    setMentionIdx(0);
                    setMentionOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (!showMention) return;
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setMentionIdx(Math.min(mentionIdx + 1, hits.length - 1));
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setMentionIdx(Math.max(mentionIdx - 1, 0));
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      if (hits[mentionIdx]) pickMember(hits[mentionIdx].id);
                    } else if (e.key === "Escape") {
                      e.stopPropagation();
                      setMentionOpen(false);
                    }
                  }}
                />
                <ul className="mlist" id="mention-list" role="listbox" hidden={!showMention}>
                  {hits.length ? (
                    hits.map((r, i) => (
                      <li
                        key={r.id}
                        role="option"
                        id={`opt-${i}`}
                        data-pick={r.id}
                        aria-selected={i === mentionIdx}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          pickMember(r.id);
                        }}
                      >
                        <Avatar name={r.name} size={30} />
                        <div>
                          <div className="nm">
                            {r.name} <span className="handle">@{r.handle}</span>
                          </div>
                          <div className="sub">{[r.position, r.institution].filter(Boolean).join(", ")}</div>
                        </div>
                      </li>
                    ))
                  ) : (
                    <li className="none">
                      {q ? `No registered researcher matches “${q}”. They need to create a profile first.` : "Everyone registered is already in this group."}
                    </li>
                  )}
                </ul>
              </div>
              <datalist id="roles">
                {ROLE_SUGGESTIONS.map((x) => (
                  <option key={x} value={x} />
                ))}
              </datalist>
            </div>

            <div className="fsec">
              <h2>Track record</h2>
              <p className="hint">
                Members, publications, active studies and participants recruited are counted automatically. Citations are summed from your members' own
                figures, so each member should list their publications and refresh their figures on their own profile.
              </p>
              <div className="row2">
                <Field label="Active grants">
                  <input name="grants" type="number" min="0" defaultValue={v.grants ?? ""} />
                </Field>
              </div>
            </div>

            <div className="fsec">
              <h2>Publications</h2>
              <p className="hint">Listed newest first on the group page.</p>
              <div id="pubs">
                {pubs.length ? (
                  pubs.map((p, i) => (
                    <div className="rep" key={i}>
                      <div className="rep-head">
                        <span>Publication {i + 1}</span>
                        <button type="button" className="link small" onClick={() => setPubs(pubs.filter((_, j) => j !== i))}>
                          Remove
                        </button>
                      </div>
                      <Field label="Title" required>
                        <input data-p={i} data-k="title" required maxLength="300" value={p.title} onChange={(e) => setPub(i, "title", e.target.value)} />
                      </Field>
                      <div className="f field-stack">
                        <span className="req">Authors</span>
                        <AuthorNames names={p.authorNames || [""]} onChange={(names) => setPub(i, "authorNames", names)} />
                      </div>
                      <div className="row2">
                        <Field label="Journal or venue" required>
                          <input data-p={i} data-k="venue" required maxLength="200" value={p.venue} onChange={(e) => setPub(i, "venue", e.target.value)} />
                        </Field>
                        <Field label="Year" required>
                          <input data-p={i} data-k="year" type="number" required min="1900" max={year + 1} value={p.year} onChange={(e) => setPub(i, "year", e.target.value)} />
                        </Field>
                      </div>
                      <Field label="Link">
                        <input data-p={i} data-k="url" type="url" value={p.url || ""} onChange={(e) => setPub(i, "url", e.target.value)} placeholder="https://doi.org/…" />
                      </Field>
                    </div>
                  ))
                ) : (
                  <p className="rep-empty">No publications added.</p>
                )}
              </div>
              <button type="button" className="btn" onClick={() => setPubs([...pubs, { title: "", authorNames: [""], venue: "", year: "", url: "" }])}>
                Add a publication
              </button>
            </div>

            <div className="fsec">
              <h2>Looking for</h2>
              <p className="hint">Jobs and collaborations. Studies you link to this group show up here automatically.</p>
              <div id="openings">
                {openings.length ? (
                  openings.map((o, i) => (
                    <div className="rep" key={i}>
                      <div className="rep-head">
                        <span>Opening {i + 1}</span>
                        <button type="button" className="link small" onClick={() => setOpenings(openings.filter((_, j) => j !== i))}>
                          Remove
                        </button>
                      </div>
                      <div className="row2">
                        <Field label="Type">
                          <select data-o={i} data-k="type" value={o.type} onChange={(e) => setOpening(i, "type", e.target.value)}>
                            {OPENING_TYPES.map((t) => (
                              <option key={t}>{t}</option>
                            ))}
                          </select>
                        </Field>
                        <Field label="Apply by">
                          <input data-o={i} data-k="deadline" type="date" value={o.deadline || ""} onChange={(e) => setOpening(i, "deadline", e.target.value)} />
                        </Field>
                      </div>
                      <Field label="Title" required>
                        <input data-o={i} data-k="title" required maxLength="160" value={o.title} onChange={(e) => setOpening(i, "title", e.target.value)} placeholder="e.g. Funded PhD in AI security" />
                      </Field>
                      <Field label="Details">
                        <textarea data-o={i} data-k="detail" rows="2" maxLength="600" value={o.detail || ""} onChange={(e) => setOpening(i, "detail", e.target.value)} />
                      </Field>
                    </div>
                  ))
                ) : (
                  <p className="rep-empty">No openings right now.</p>
                )}
              </div>
              <button type="button" className="btn" onClick={() => setOpenings([...openings, { type: "PhD position", title: "", detail: "", deadline: "" }])}>
                Add an opening
              </button>
            </div>

            <div className="fsec">
              <h2>Visibility</h2>
              <p className="hint">
                {isLead ? "Choose who can find this group page." : "Only the group lead can change this setting."}
              </p>
              <div className="radio-row">
                <label className="check">
                  <input type="radio" name="visibility" value="public" defaultChecked={v.visibility === "public"} disabled={!isLead} /> Public: anyone can
                  see it, signed in or not
                </label>
                <label className="check">
                  <input type="radio" name="visibility" value="private" defaultChecked={v.visibility !== "public"} disabled={!isLead} /> Private: only
                  signed-in researchers can see it
                </label>
              </div>
            </div>
            <div className="actions">
              <SubmitButton className="btn btn-solid">{editing ? "Save changes" : "Publish group page"}</SubmitButton>
              <a className="btn" href={editing ? groupHref(g) : "#/profile"}>
                Cancel
              </a>
              <span className="spacer" />
              {editing && g.ownerId === me.id && (
                <button type="button" className="btn btn-danger" onClick={() => onDelete(g)}>
                  Delete group
                </button>
              )}
            </div>
          </div>
        </Form>
      </div>
    </div>
  );
}
