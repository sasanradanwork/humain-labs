"use strict";
const { screenFields } = require("./moderation");
const { startStripeCheck } = require("./idcheck");
const crypto = require("node:crypto");
const V = require("./validate");
const { PLATFORM_FEE_RATE, FEE_PERCENT, feeBreakdown, entry, studyMoney, gbp, pence, pounds } = require("./money");
const { forecast } = require("./forecast");
const EL = require("./eligibility");
const { trendFor } = require("./trending");
const { newGroupId, newResearcherId } = require("./ids");
const { scoreFor, yearsBack } = require("./ranking");
const { lookup: lookupDoi, citationCounts } = require("./crossref");
const { FIELDS, POSITIONS, COUNTRY_NAMES, DISCIPLINES, EVENT_TYPES } = require("./lists");
// Stripe wants ISO ("GB"); the rest of the site stores the country as a person reads it.
const { countryCode } = require("./payouts");
// A short bio is a paragraph or two, not a CV.
const BIO_WORDS = 300;
const { harvardAuthors } = require("./harvard");
const { writingNames, listsAuthor, wrongAuthorMessage } = require("./authors");
const A = require("./accounts");
const { isCover } = require("./covers");
const { HttpError, bad } = V;

const newId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 16);
const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
// A study is open to applications up to and including its closing date.
const isOpen = (s, now = Date.now()) => !s.closesAt || s.closesAt >= today(now);
const ok = (json, status = 200) => ({ status, json });

function needUser(principal) {
  if (!principal) throw new HttpError(401, "Sign in to do this.");
  return principal;
}
/**
 * The profile belonging to whoever is calling, and nobody else's.
 *
 * The empty check is not paranoia about this code: it is about the query. A lookup by a
 * blank or missing value would match every record that also has one — the seeded profiles
 * carry an empty userId — and the caller would be handed a stranger's profile to edit.
 * Refusing to look at all is the only safe answer to "who is nobody?".
 */
async function myResearcher(repo, principal) {
  if (!principal || !principal.userId) return null;
  const [r] = await repo.where("researchers", "userId", principal.userId);
  if (r && r.userId !== principal.userId) return null;
  return r || null;
}
async function needResearcher(repo, principal) {
  needUser(principal);
  const r = await myResearcher(repo, principal);
  if (!r) throw new HttpError(403, "Create your researcher profile first.");
  return r;
}
// Participant profiles are keyed by a hash of the sign-in id, so the id reveals nothing about the person.
const participantId = (userId) => "p-" + crypto.createHash("sha256").update(String(userId)).digest("hex").slice(0, 40);
async function myParticipant(repo, principal) {
  if (!principal) return null;
  return repo.get("participants", participantId(principal.userId));
}
// Sign-in ids and pending confirmation codes never leave the server.
const publicParticipant = ({ userId, emailCode, ...p }) => p;
// Ratings are summarised per participant, across every study they have taken part in.
const participantKey = ({ userId, email }) => userId || String(email || "").toLowerCase();
function ratingSummaries(applications) {
  const totals = new Map();
  for (const a of applications) {
    if (!a.rating || a.status === "withdrawn") continue;
    const k = participantKey(a);
    const t = totals.get(k) || { count: 0, sum: 0 };
    t.count += 1; t.sum += Number(a.rating.stars) || 0;
    totals.set(k, t);
  }
  return new Map([...totals].map(([k, t]) => [k, { count: t.count, average: Math.round((t.sum / t.count) * 10) / 10 }]));
}

// A participant's own record. The stars they were given are summarised here, but researchers'
// written comments stay private to the researcher who wrote them.
function participantStats(apps) {
  const live = apps.filter((a) => a.status !== "withdrawn");
  const rated = live.filter((a) => a.rating);
  const sum = rated.reduce((n, a) => n + (Number(a.rating.stars) || 0), 0);
  return {
    applied: apps.length,
    active: live.length,
    withdrawn: apps.length - live.length,
    completed: live.filter((a) => (Number.isInteger(a.stage) ? a.stage : 0) >= 4).length,
    rating: { count: rated.length, average: rated.length ? Math.round((sum / rated.length) * 10) / 10 : null },
  };
}

// What other researchers may see. Sign-in ids and pending verification codes never leave the
// server, and nor does who endorsed whom: endorsements leave as counts per year, so a
// researcher can see their standing without seeing which colleagues voted for them.
// A former name is the author's own business, so the other names someone publishes under
// stay on their own copy of the profile and never travel with the public one.
//
// This names what to KEEP, not what to remove. It used to do the opposite, and that is
// the wrong way round for anything that leaves the server: a field added to a researcher
// record was public the moment it was saved, and nobody had to decide that. The billing
// fields proved it — a customer id, a card brand and its last four digits travelled on
// every public copy of a profile until someone noticed. With an allow-list a new field
// is private until it is named here, so the failure is a missing field on a page rather
// than somebody's card details on the internet.
const PUBLIC_RESEARCHER_FIELDS = [
  "id", "publicId", "handle", "name", "position", "institution", "ror", "department",
  "country", "field", "discipline", "bio", "photo", "visibility",
  // Public before this list existed, and the profile page shows it: a participant
  // needs a way to reach the researcher running a study. Kept deliberately rather
  // than dropped by the change to an allow-list, which is a different decision from
  // the one this change was making.
  "email",
  "linkedin", "scholar", "orcid",
  "interests", "highlights", "schedule", "publications",
  "academicRoles", "researchRoles", "memberships",
  "verified", "idVerified", "review", "createdAt", "updatedAt",
  // Derived from the papers they list, so public with them.
  "metrics",
  // Kept, then filtered below to the agreements both sides have accepted.
  "supervising",
];
const publicResearcher = (researcher) => {
  const r = {};
  for (const key of PUBLIC_RESEARCHER_FIELDS) {
    if (researcher && researcher[key] !== undefined) r[key] = researcher[key];
  }
  const { cardPaymentMethodId, endorsements } = researcher || {};
  return ({
  ...r,
  // Shown as the third rung of the verification ladder: a researcher who can actually
  // pay is a different proposition to one who merely says they will.
  canPay: !!cardPaymentMethodId,
  // A request nobody has answered is not a fact about either person yet, so it stays off
  // every copy of the profile but the supervisor's own.
  ...(r.supervising ? { supervising: r.supervising.filter(supervisionAgreed) } : {}),
  endorsed: Object.fromEntries(Object.entries(endorsements || {}).map(([y, v]) => [y, Object.keys(v || {}).length])),
  });
};
// The same, plus the years the person asking has already endorsed them for, so their own
// buttons show the right state.
const researcherFor = (r, meId) => ({
  ...publicResearcher(r),
  youEndorsed: Object.entries(r.endorsements || {})
    .filter(([, v]) => meId && v && v[meId])
    .map(([y]) => Number(y)),
});
// Public group pages, as seen by anyone: no member list, owner id or review notes. Members are counted only.
const publicGroup = ({ members, ownerId, deputyId, review, citations, ...g }) => ({ ...g, memberCount: (members || []).length });
/** How many of these groups each researcher is in, as { researcherId: count }. */
function countGroups(groups) {
  const n = {};
  for (const g of groups) for (const m of g.members || []) if (m.researcherId) n[m.researcherId] = (n[m.researcherId] || 0) + 1;
  return n;
}
function canEditGroup(g, researcherId) {
  return !!researcherId && (g.ownerId === researcherId || (g.members || []).some((m) => m.researcherId === researcherId && m.canEdit));
}

/* ---------- read ---------- */
// Participant-facing data: open studies from verified researchers only, with just enough
// about who runs them, plus a trending score (no applicant numbers).
async function publicData({ repo, now = Date.now() }) {
  const [studies, researchers, groups, everyApplication, participants] = await Promise.all([repo.all("studies"), repo.all("researchers"), repo.all("groups"), repo.all("applications"), repo.all("participants")]);
  // Withdrawn applications no longer count towards reach or trending.
  const applications = everyApplication.filter((a) => a.status !== "withdrawn");
  const rById = new Map(researchers.map((r) => [r.id, r]));
  const gById = new Map(groups.map((g) => [g.id, g]));
  // Where participants are based, as counts per country. No applicant details, and no
  // per-study numbers: those stay with each study's own researcher.
  const byCountry = {};
  for (const a of applications) { const c = a.country || "Unknown"; byCountry[c] = (byCountry[c] || 0) + 1; }
  // Registered participants and researchers, counted by country, for the Reach page.
  const count = (list) => list.reduce((m, x) => { const c = x.country || "Unknown"; m[c] = (m[c] || 0) + 1; return m; }, {});
  const openStudies = studies.filter((s) => rById.get(s.researcherId)?.verified && isOpen(s, now));
  return ok({
    groups: groups.filter((g) => g.visibility === "public").map(publicGroup),
    // How many public groups each researcher belongs to, keyed by researcher id.
    //
    // A visitor's copy of a group carries a member count and no names, on purpose. That
    // leaves the passport with nothing to count, so it used to read "0 research groups"
    // for somebody plainly in one — a confident wrong answer rather than a missing one.
    // The number comes from the server instead, which says what the passport needs to
    // say without saying who else is in the room.
    groupCounts: countGroups(groups.filter((g) => g.visibility === "public")),
    // Researchers who chose to be listed publicly, exactly as public groups are. Their
    // email stays behind the sign-in, because a public profile is not an invitation to
    // be mailed by anyone who finds the page.
    researchers: researchers
      .filter((r) => r.visibility === "public" && r.verified)
      .map(({ email, supervising, ...r }) => publicResearcher(r)),
    // The leaderboard ranks every verified researcher, so a private profile is not
    // simply missing from the standings and nobody's rank is flattered by who happens
    // to be listed. Only the totals travel: a private researcher's row carries their
    // name, institution and scores, and nothing else — no publications, no email, no
    // handle to look them up by, and the page does not link to their page.
    baseline: await monthlyBaseline(repo, researchers.filter((r) => r.verified), now),
    ranked: researchers
      .filter((r) => r.verified)
      .map((r) => ({
        id: r.id,
        name: r.name,
        institution: r.institution,
        country: r.country,
        discipline: r.discipline || "",
        visibility: r.visibility === "public" ? "public" : "private",
        ...(r.visibility === "public" ? { publicId: r.publicId, handle: r.handle } : {}),
        scores: Object.fromEntries(
          yearsBack(new Date(now).getFullYear()).map((y) => [y, scoreFor(r, y)])
        ),
      })),
    reach: {
      total: applications.length, byCountry,
      participants: participants.length, participantsByCountry: count(participants),
      researchers: researchers.length, researchersByCountry: count(researchers),
      openStudies: openStudies.length,
    },
    studies: studies
      .filter((s) => rById.get(s.researcherId)?.verified && isOpen(s, now))
      .map(({ budget, ...s }) => ({
        ...s,
        researcherVerified: rById.get(s.researcherId).verified,
        groupName: (s.groupId && gById.get(s.groupId)?.name) || "",
        trend: trendFor(s, applications, now),
      })),
  });
}

// Researcher-only data: the directory, group pages and recruitment counts.
async function network({ repo, principal, now = Date.now() }) {
  const me = await needResearcher(repo, principal);
  const [researchers, groups, everyApplication, participants, allStudies] = await Promise.all([repo.all("researchers"), repo.all("groups"), repo.all("applications"), repo.all("participants"), repo.all("studies")]);
  const applications = everyApplication.filter((a) => a.status !== "withdrawn");
  // Only aggregate counts leave the server; applicant details never do.
  const byCountry = {}, byStudy = {};
  for (const a of applications) {
    byStudy[a.studyId] = (byStudy[a.studyId] || 0) + 1;
    const c = a.country || "Unknown";
    byCountry[c] = (byCountry[c] || 0) + 1;
  }
  // A researcher's own studies, including any hidden from participants because they're not verified.
  const myStudies = (await repo.where("studies", "researcherId", me.id)).map((s) => ({ ...s, hidden: !me.verified }));
  const countBy = (list) => list.reduce((m, x) => { const c = x.country || "Unknown"; m[c] = (m[c] || 0) + 1; return m; }, {});
  const rIds = new Map(researchers.map((r) => [r.id, r]));
  const openStudies = allStudies.filter((s) => rIds.get(s.researcherId)?.verified && isOpen(s)).length;
  return ok({
    researchers: researchers.map((r) => researcherFor(r, me.id)), groups, myStudies,
    baseline: await monthlyBaseline(repo, researchers.filter((r) => r.verified), now),
    stats: {
      total: applications.length, byCountry, byStudy,
      participants: participants.length, participantsByCountry: countBy(participants),
      researchers: researchers.length, researchersByCountry: countBy(researchers),
      openStudies,
    },
  });
}

/**
 * Every answer the API gives can carry a fresh cookie, so a session in daily use never
 * runs out mid-task. Without this the clock starts at sign-in and does not stop: someone
 * who uses the site every day would still be thrown out thirty days later, in the middle
 * of whatever they were doing, with no way to tell why.
 *
 * It is reissued only when a reasonable part of the life has passed, so an ordinary page
 * load does not set a cookie it did not need to.
 */
const RENEW_AFTER_DAYS = 7;
function renewal(principal, now = Date.now()) {
  if (!principal || principal.provider !== "password" || !principal.expiresAt) return undefined;
  const left = principal.expiresAt - now;
  if (left > (A.SESSION_DAYS - RENEW_AFTER_DAYS) * 86400000) return undefined;
  const token = A.signSession({ id: A.accountIdFrom(principal.userId), email: principal.details, sessions: principal.sessions || 0 }, now);
  return token ? A.sessionCookie(token) : undefined;
}

async function me({ repo, principal }) {
  if (!principal) return ok({ user: null, researcher: null, participant: null, stats: null });
  const r = await myResearcher(repo, principal);
  const p = r ? null : await myParticipant(repo, principal);
  const stats = p ? participantStats(await repo.where("applications", "userId", principal.userId)) : null;
  // Someone who registered with an email address gave their name at the same time, and
  // the profile form should start from it rather than from their email address.
  const account = principal.provider === "password" ? await repo.get("accounts", A.accountIdFrom(principal.userId)) : null;
  const res = ok({
    user: { name: principal.details, provider: principal.provider, displayName: (account && account.name) || "" },
    // Their own copy keeps the other names, because the profile form has to show them.
    researcher: r ? { ...publicResearcher(r), alsoKnownAs: r.alsoKnownAs || [], supervising: r.supervising || [] } : null,
    participant: p ? publicParticipant(p) : null,
    stats,
    notifications: await notificationsFor(repo, principal, { researcher: r, participant: p }),
  });
  const fresh = renewal(principal);
  return fresh ? { ...res, cookie: fresh } : res;
}


/**
 * What this deployment can actually do, for the status page and for the forms that depend
 * on it. Booleans only: whether a thing is configured, never the configuration itself.
 *
 * A form that asks for an email address and then answers 503 has wasted the person's time
 * and told them nothing they can act on. Knowing in advance lets the page say so up front
 * and point somewhere useful instead.
 */
function features({ mailer }) {
  return { passwords: !!A.secret(), email: !!mailer, codesShown: process.env.DEV_SHOW_CODES === "1" };
}

/**
 * Whether the deployment is actually working, not just answering.
 *
 * The old answer was three booleans about configuration, which a monitor can watch
 * for years while the database is unreachable. This one tries the database, because
 * a health check that does not touch its dependencies only tells you the web server
 * is up — which was never the thing in doubt.
 *
 * Cosmos is the only hard dependency: without it nothing works, so a failure here
 * answers 503 and a monitor can page on it. Stripe and mail are reported as
 * configured or not rather than called, because a health check should not spend a
 * third party's rate limit every minute, and because the site still does most of
 * what it does without either.
 */
async function health({ repo, mailer, pay, bill, now = Date.now() }) {
  const started = now;
  let db = { ok: false };
  try {
    // A read of a container that is certain to exist, cheap and side-effect free.
    await repo.get("votes", "health-probe");
    db = { ok: true, ms: Date.now() - started };
  } catch (e) {
    db = { ok: false, error: e.code || e.name || "unreachable" };
  }
  const body = {
    ok: db.ok,
    backend: "azure",
    checks: {
      database: db,
      // Configured, not called: see above.
      stripe: { configured: !!(pay || bill), mode: bill && bill.stub ? "stand-in" : pay || bill ? "live key" : "off" },
      email: { configured: !!mailer },
    },
    features: features({ mailer }),
  };
  return db.ok ? ok(body) : { status: 503, json: body };
}

/* ---------- signing in with an email address and a password ----------
 * Microsoft and GitHub stay as the quicker way in for people who have those accounts.
 * This is the way in for everyone else, which matters most for participants: taking part
 * in a study should not ask someone to hold a developer account first.
 *
 * The email address is only an identifier here. It is confirmed separately, by the checks
 * that already exist — the institution address a researcher verifies, and the address a
 * participant confirms before applying — so registering does not by itself vouch for it.
 */
const MIN_PASSWORD = 10;
// Said to people, not to operators. Neither names a setting, because neither is something
// the person reading it can change; both say what to do instead.
const NO_PASSWORDS = "Signing in with a password isn't available right now. Use Microsoft or GitHub, or get in touch and we'll help.";
const NO_EMAIL = "We can't send email at the moment, so we can't send you a code. Get in touch and we'll sort your account out by hand.";
const accountKey = (email) => "acct:" + crypto.createHash("sha256").update(String(email).toLowerCase()).digest("hex").slice(0, 32);

/** The same answer whether the address is unknown or the password is wrong. */
const WRONG = "That email address and password don't match an account.";

function passwordRules(v) {
  const p = String(v == null ? "" : v);
  if (p.length < MIN_PASSWORD) throw bad(`Your password needs at least ${MIN_PASSWORD} characters. A short phrase you'll remember works well.`);
  if (p.length > 200) throw bad("That password is too long.");
  // Length does the work; this only catches the handful of passwords everyone tries.
  if (/^(password|12345|qwerty|letmein|humain)/i.test(p)) throw bad("That password is too easy to guess. Try a phrase of a few words instead.");
  return p;
}

/**
 * How often one caller may do something that costs us a record.
 *
 * Signing in is already held back by the account's own lockout, but creating an
 * account has no account to count against yet, so the count is kept against the
 * caller instead — stored as a hash, because we have no reason to keep a log of
 * who visited from where and every reason not to.
 *
 * The window rolls: the count resets once the oldest attempt in it has aged out.
 * A person registering for themselves never reaches the limit; a script filling
 * the table does so immediately.
 */
async function tooMany(repo, what, ip, { max, windowMs }, now = Date.now()) {
  if (!ip) return; // nothing to count against, so nothing to count
  const id = `lim:${what}:${crypto.createHash("sha256").update(String(ip)).digest("hex").slice(0, 32)}`;
  const doc = (await repo.get("limits", id)) || { id, hits: [] };
  const hits = (doc.hits || []).filter((t) => now - t < windowMs);
  if (hits.length >= max) {
    const wait = Math.ceil((windowMs - (now - hits[0])) / 60000);
    throw new HttpError(429, `That's a lot of attempts from one place. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`);
  }
  await repo.upsert("limits", { ...doc, hits: [...hits, now], at: new Date(now).toISOString() });
}

async function registerAccount({ repo, body, ip, now = Date.now() }) {
  if (!A.secret()) throw new HttpError(503, NO_PASSWORDS);
  // Forty an hour from one address. That sounds generous for a person because it is
  // not aimed at a person: a university puts a whole campus behind one address, and
  // mobile networks put thousands of people behind one, so the population this site
  // recruits from is exactly the population that shares addresses. A seminar signing
  // up together has to work. A script filling the table wants thousands, so it still
  // stops at the fortieth and the table stays the size a person could have made it.
  await tooMany(repo, "register", ip, { max: 40, windowMs: 3600000 }, now);
  const b = body || {};
  const email = V.email(b.email, "Email", { required: true }).toLowerCase();
  const password = passwordRules(b.password);
  const name = V.str(b.name, "Full name", { required: true, max: 120 });
  const id = accountKey(email);
  // Says what to do about it, rather than only that it happened: somebody who deleted a
  // profile and came back to register again needs to know the way through.
  if (await repo.get("accounts", id))
    throw bad("There's already an account with that email address. Sign in instead — to start again with this address, sign in and close the account first — or register with a different one.");
  const doc = { id, email, name, password: A.hashPassword(password), createdAt: today(now) };
  await repo.upsert("accounts", doc);
  return { status: 201, json: { user: { name: email, provider: "password" } }, cookie: A.sessionCookie(A.signSession({ id, email, sessions: 0 }, now)) };
}

/**
 * How many wrong passwords in a row before an account stops answering, and for how long.
 *
 * scrypt already makes each guess cost something, but cost alone does not stop a patient
 * attacker working through a list. After a run of failures the account refuses to be
 * guessed at for a while, and the wait grows with each further run, so a slow attack
 * becomes a hopeless one. A correct password clears the count, so somebody who mistypes
 * theirs a few times and then gets it right is never held up.
 */
const LOCK_AFTER = 5;
const LOCK_STEPS = [60, 300, 900, 3600]; // seconds, by how many runs of failures there have been

function lockState(doc, now) {
  const f = (doc && doc.failed) || null;
  if (!f || !f.until || f.until <= now) return null;
  return Math.ceil((f.until - now) / 1000);
}

async function signInAccount({ repo, body, now = Date.now() }) {
  if (!A.secret()) throw new HttpError(503, NO_PASSWORDS);
  const b = body || {};
  const email = V.email(b.email, "Email", { required: true }).toLowerCase();
  const doc = await repo.get("accounts", accountKey(email));

  const waiting = lockState(doc, now);
  if (waiting)
    throw new HttpError(
      429,
      `Too many wrong passwords. Try again in ${waiting < 90 ? `${waiting} seconds` : `${Math.ceil(waiting / 60)} minutes`}, or reset your password.`
    );

  // Hash anyway when there is no account, so a missing address and a wrong password take
  // the same time to answer and the form cannot be used to find out who has registered.
  const okPassword = doc ? A.passwordMatches(String(b.password || ""), doc.password) : A.passwordMatches(String(b.password || ""), A.hashPassword("no account here"));
  if (!doc || !okPassword) {
    if (doc) {
      const had = doc.failed || { count: 0, runs: 0 };
      const count = had.count + 1;
      const failed =
        count >= LOCK_AFTER
          ? { count: 0, runs: had.runs + 1, until: now + LOCK_STEPS[Math.min(had.runs, LOCK_STEPS.length - 1)] * 1000 }
          : { count, runs: had.runs, until: 0 };
      await repo.upsert("accounts", { ...doc, failed });
    }
    throw new HttpError(401, WRONG);
  }

  // Right first time or right in the end, the slate is clean either way.
  if (doc.failed) await repo.upsert("accounts", { ...doc, failed: null });
  return { status: 200, json: { user: { name: doc.email, provider: "password" } }, cookie: A.sessionCookie(A.signSession({ id: doc.id, email: doc.email, sessions: doc.sessions || 0 }, now)) };
}

async function signOutAccount() {
  return { status: 200, json: { ok: true }, cookie: A.sessionCookie("") };
}

/** Changing a password, for someone already signed in with one. */
async function changePassword({ repo, principal, body, now = Date.now() }) {
  needUser(principal);
  if (principal.provider !== "password") throw bad("This account signs in with " + (principal.provider || "another provider") + ", so there's no password here to change.");
  const doc = await repo.get("accounts", String(principal.userId).replace(/^pw:/, ""));
  if (!doc) throw new HttpError(404, "That account no longer exists.");
  if (!A.passwordMatches(String((body || {}).current || ""), doc.password)) throw new HttpError(401, "That isn't your current password.");
  const next = passwordRules((body || {}).password);
  const sessions = (doc.sessions || 0) + 1;
  await repo.upsert("accounts", { ...doc, password: A.hashPassword(next), sessions, updatedAt: today(now) });
  // Raising the generation signs every other device out; this one gets a fresh cookie.
  return { status: 200, json: { ok: true }, cookie: A.sessionCookie(A.signSession({ id: doc.id, email: doc.email, sessions }, now)) };
}


/* ---------- resetting a forgotten password ----------
 * The same shape as the institution-email check above: a six-digit code, held as a salted
 * hash with a short life, a limit on guesses and a wait between sends.
 *
 * Asking for a code says nothing about whether the address has an account. Someone who
 * types an address that isn't registered gets the same answer as someone who types one
 * that is, because the reply to "is this person a member of this site" should not be free
 * to anyone who can guess an email address.
 */
const RESET_TTL_MS = 30 * 60 * 1000;

async function resetStart({ repo, body, mailer, now = Date.now() }) {
  if (!A.secret()) throw new HttpError(503, NO_PASSWORDS);
  const email = V.email(body && body.email, "Email", { required: true }).toLowerCase();
  const doc = await repo.get("accounts", accountKey(email));
  const same = { sent: true, email };

  if (!doc) return ok(same); // no account: the same answer, and nothing sent
  const held = doc.reset;
  if (held && held.sentAt && now - held.sentAt < RESEND_MS)
    throw new HttpError(429, "A code was sent less than a minute ago. Check your inbox, or try again shortly.");

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  const salt = crypto.randomBytes(8).toString("hex");
  await repo.upsert("accounts", {
    ...doc,
    reset: { salt, codeHash: hashCode(code, salt), sentAt: now, expiresAt: now + RESET_TTL_MS, attempts: 0 },
  });
  if (mailer) {
    await mailer.send({
      to: doc.email,
      subject: "Reset your HumAIn Labs password",
      text:
        `Your HumAIn Labs password reset code is ${code}. It expires in 30 minutes.\n\n` +
        "Enter it on the page you started from, along with the new password you want.\n\n" +
        "If you didn't ask to reset your password, you can ignore this email \u2014 nothing has changed, and your current password still works.",
    });
    return ok(same);
  }
  // No email service configured (local development only): hand the code back so the flow
  // can be tested end to end.
  if (process.env.DEV_SHOW_CODES === "1") return ok({ ...same, sent: false, devCode: code });
  throw new HttpError(503, NO_EMAIL);
}

async function resetConfirm({ repo, body, now = Date.now() }) {
  if (!A.secret()) throw new HttpError(503, NO_PASSWORDS);
  const b = body || {};
  const email = V.email(b.email, "Email", { required: true }).toLowerCase();
  const code = V.str(b.code, "Code", { required: true, max: 10 }).replace(/\s/g, "");
  const password = passwordRules(b.password);
  const doc = await repo.get("accounts", accountKey(email));
  const held = doc && doc.reset;
  // One answer for every way of being wrong about the address or the code, so this can't
  // be used to find out who has registered either.
  const WRONG_CODE = "That code isn't right, or it has expired. Ask for a new one.";
  if (!held || now > held.expiresAt) throw bad(WRONG_CODE);
  if (held.attempts >= MAX_ATTEMPTS) throw new HttpError(429, "Too many wrong codes. Ask for a new one.");
  if (hashCode(code, held.salt) !== held.codeHash) {
    await repo.upsert("accounts", { ...doc, reset: { ...held, attempts: held.attempts + 1 } });
    throw bad(`${WRONG_CODE} ${MAX_ATTEMPTS - held.attempts - 1} tries left.`);
  }

  // The code is spent the moment it works, and the generation goes up, which signs out
  // anyone still holding a session on the old password.
  const { reset, ...rest } = doc;
  const sessions = (doc.sessions || 0) + 1;
  // Proving you can read the mailbox is a better answer than waiting out a lock, so it
  // clears one. Otherwise the way out of being locked out would be to do nothing.
  await repo.upsert("accounts", { ...rest, password: A.hashPassword(password), sessions, failed: null, updatedAt: today(now) });
  return {
    status: 200,
    json: { user: { name: doc.email, provider: "password" } },
    cookie: A.sessionCookie(A.signSession({ id: doc.id, email: doc.email, sessions }, now)),
  };
}

/* ---------- researcher profile ---------- */
// Public text is screened before it's saved; a flagged-for-review note is stored on the record, a blocked one is refused.
function setReview(doc, review) {
  if (review) doc.review = review; else delete doc.review;
  return doc;
}
const studyText = (s) => ({ "Study title": s.title, "What's involved": s.description, "Who can take part": s.criteria });
const ID_REQUIRED = "Verify your identity first. You can do this from your details page or your researcher area, and it only takes a few minutes.";

/**
 * The fuller profile: everything a researcher's own page shows beyond the basics.
 * Each list is capped and every field validated, because all of it is public.
 */
function profileDetail(b) {
  const year = new Date().getFullYear();
  const span = (x, i, what) => ({
    from: V.int(x.from, `${what} ${i + 1} start year`, { min: 1900, max: year + 1 }),
    // Left empty, the role reads as current.
    to: V.int(x.to, `${what} ${i + 1} end year`, { min: 1900, max: year + 10 }),
  });
  return {
    // An interest is a path down from the researcher's discipline — ["HCI", "Technostress"]
    // — so the profile can draw them as a tree. A plain string reads as a one-step path,
    // which is what profiles written before this change hold.
    interests: V.list(b.interests, "Research interests", 24)
      .map((x, i) =>
        (Array.isArray(x) ? x : [x])
          .slice(0, 4)
          .map((part, j) => V.str(part, `Research interest ${i + 1}, level ${j + 1}`, { max: 60 }))
          .filter(Boolean)
      )
      .filter((path) => path.length),
    highlights: V.list(b.highlights, "Highlights", 8).map((raw, i) => {
      const h = raw || {};
      return {
        title: V.str(h.title, `Highlight ${i + 1}`, { required: true, max: 160 }),
        detail: V.str(h.detail, `Highlight ${i + 1} detail`, { max: 400 }),
        year: V.int(h.year, `Highlight ${i + 1} year`, { min: 1900, max: year + 1 }),
      };
    }),
    /**
     * Talks and conferences, kept in date order so the page never has to work out what
     * is coming next. An entry without a date could never be scheduled, so the date is
     * the one thing besides the title that is required.
     */
    schedule: V.list(b.schedule, "Schedule", 40).map((raw, i) => {
      const e = raw || {};
      const starts = V.date(e.date, `Event ${i + 1} date`);
      if (!starts) throw bad(`Event ${i + 1} needs a date.`);
      const ends = V.date(e.endDate, `Event ${i + 1} end date`);
      if (ends && ends < starts) throw bad(`Event ${i + 1} ends before it starts.`);
      return {
        title: V.str(e.title, `Event ${i + 1}`, { required: true, max: 160 }),
        type: V.choice(e.type, `Event ${i + 1} type`, EVENT_TYPES, { required: true }),
        date: starts,
        endDate: ends,
        place: V.str(e.place, `Event ${i + 1} place`, { max: 160 }),
        url: V.url(e.url, `Event ${i + 1} link`),
        detail: V.str(e.detail, `Event ${i + 1} detail`, { max: 400 }),
      };
    }).sort((a, z) => a.date.localeCompare(z.date)),
    // Only the DOIs travel. Everything about a publication is fetched from Crossref in
    // putProfile, so what the client claims about a paper never reaches the record.
    publications: V.list(b.publications, "Publications", 300)
      .map((raw, i) => V.doi((raw || {}).doi ?? raw, `Publication ${i + 1} DOI`))
      .filter(Boolean)
      .map((doi) => ({ doi })),
    academicRoles: V.list(b.academicRoles, "Academic roles", 20).map((raw, i) => {
      const a = raw || {};
      return {
        title: V.str(a.title, `Academic role ${i + 1}`, { required: true, max: 160 }),
        org: V.str(a.org, `Academic role ${i + 1} institution`, { max: 160 }),
        ...span(a, i, "Academic role"),
      };
    }),
    researchRoles: V.list(b.researchRoles, "Research roles", 20).map((raw, i) => {
      const a = raw || {};
      return {
        // Editor-in-Chief, Associate Editor, programme committee, and so on.
        title: V.str(a.title, `Research role ${i + 1}`, { required: true, max: 160 }),
        org: V.str(a.org, `Research role ${i + 1} journal or body`, { max: 200 }),
        ...span(a, i, "Research role"),
      };
    }),
    memberships: V.list(b.memberships, "Professional memberships", 20).map((raw, i) => {
      const m = raw || {};
      return {
        body: V.str(m.body, `Membership ${i + 1}`, { required: true, max: 200 }),
        grade: V.str(m.grade, `Membership ${i + 1} grade`, { max: 80 }),
        since: V.int(m.since, `Membership ${i + 1} year joined`, { min: 1900, max: year + 1 }),
      };
    }),
  };
}

/**
 * Who this researcher supervises. Stored as ids so the entries stay correct when
 * someone changes their name, and checked here so a profile can't list a stranger.
 *
 * Supervision is a claim about somebody else, and it shows on their page as much as on
 * yours, so adding someone asks them rather than tells them. A new entry is saved pending
 * and appears on their notifications; only once they accept does it show on either page.
 * They can decline, and a declined entry is not quietly asked again on the next save.
 */
const SUPERVISION_STATES = ["pending", "accepted", "declined"];
/** Entries saved before supervision needed answering are taken as already agreed. */
const supervisionAgreed = (s) => !s.status || s.status === "accepted";

async function supervisionList(repo, b, selfId, existing = []) {
  const before = new Map((existing || []).map((s) => [s.researcherId, s]));
  const out = [], seen = new Set();
  for (const raw of V.list(b && b.supervising, "Supervising", 60)) {
    const s = raw || {};
    const id = V.str(s.researcherId, "Supervised researcher", { required: true, max: 64 });
    if (seen.has(id) || id === selfId) continue;
    if (!(await repo.get("researchers", id))) throw bad("Everyone you supervise must be a registered researcher. Add them with @ and their name.");
    seen.add(id);
    const had = before.get(id);
    out.push({
      researcherId: id,
      role: V.str(s.role, "Supervision role", { max: 80 }) || "PhD student",
      // The answer is theirs to give, so it is carried over rather than read from the
      // form: re-saving a profile can't turn a request into an agreement.
      status: had ? (SUPERVISION_STATES.includes(had.status) ? had.status : "accepted") : "pending",
      askedAt: had ? had.askedAt || had.at || today() : today(),
      ...(had && had.answeredAt ? { answeredAt: had.answeredAt } : {}),
    });
  }
  return out;
}

/**
 * The supervised researcher's answer. They are the only person who can give it, and only
 * about an entry that names them.
 */
async function respondSupervision({ repo, principal, params, body }) {
  const me = await needResearcher(repo, principal);
  const action = V.oneOf(body && body.action, "Answer", ["accept", "decline"], "");
  if (!action) throw bad("Say whether you accept or decline.");
  const supervisor = await repo.get("researchers", V.str(params && params.id, "Researcher", { required: true, max: 64 }));
  if (!supervisor) throw new HttpError(404, "That researcher no longer has a profile.");
  const list = supervisor.supervising || [];
  const row = list.find((s) => s.researcherId === me.id);
  if (!row) throw new HttpError(404, "That request is no longer there — they may have withdrawn it.");
  const next = list.map((s) =>
    s.researcherId === me.id ? { ...s, status: action === "accept" ? "accepted" : "declined", answeredAt: today() } : s
  );
  await repo.upsert("researchers", { ...supervisor, supervising: next, updatedAt: today() });
  return ok({ status: action === "accept" ? "accepted" : "declined" });
}

/**
 * What is waiting for this researcher to answer. Worked out from the records themselves
 * rather than kept as its own list, so a notification can't outlive what it is about: a
 * supervisor who deletes their profile or drops the entry takes the request with them.
 */
/**
 * What is waiting on whoever is signed in.
 *
 * Worked out from the records rather than kept as a feed, so nothing can outlive what
 * it is about: withdraw an application and its notification goes with it. That also
 * means there is no list to fall out of step with the thing it describes.
 *
 * Two fields carry what cannot be derived — whether somebody has *seen* a change.
 * `seenStage` is the stage a participant has acknowledged, and `seenEnd` marks a
 * researcher as having noticed a withdrawal. Both live on the application itself.
 */
async function notificationsFor(repo, principal, { researcher, participant } = {}) {
  const out = [];
  if (researcher) out.push(...(await pendingSupervision(repo, researcher)));

  if (researcher) {
    // One row per study, not per applicant. A study that attracts forty people should
    // not bury everything else in the bell, and the researcher acts on the pile anyway.
    const studies = (await repo.where("studies", "researcherId", researcher.id)) || [];
    for (const st of studies) {
      const waiting = [], gone = [];
      for (const a of await repo.where("applications", "studyId", st.id)) {
        const stage = Number.isInteger(a.stage) ? a.stage : 0;
        if (a.status === "withdrawn") {
          if (a.withdrawReason !== "eligibility" && !a.seenEnd) gone.push({ userId: a.userId, at: a.withdrawnAt || "" });
        } else if (stage === 0 && !a.seenApplied) waiting.push({ userId: a.userId, at: a.appliedAt || "" });
      }
      const study = { id: st.id, title: st.title };
      // The newest name stands for the group, so one applicant still reads as a person.
      const newest = (list) => list.slice().sort((x, y) => String(y.at).localeCompare(String(x.at)))[0];
      const nameOf = async (e) => ((await repo.get("participants", participantId(e.userId))) || {}).name || "Someone";
      if (waiting.length) {
        const n = newest(waiting);
        out.push({ kind: "applied", id: `applied:${st.id}`, study, count: waiting.length, who: await nameOf(n), at: n.at });
      }
      if (gone.length) {
        const n = newest(gone);
        out.push({ kind: "withdrew", id: `withdrew:${st.id}`, study, count: gone.length, who: await nameOf(n), at: n.at });
      }
    }
  }

  if (participant) {
    // The participant's own applications: moved on, or turned down at eligibility.
    for (const a of await repo.where("applications", "userId", principal.userId)) {
      const st = await repo.get("studies", a.studyId);
      if (!st) continue;
      const study = { id: st.id, title: st.title };
      const stage = Number.isInteger(a.stage) ? a.stage : 0;
      const seen = Number.isInteger(a.seenStage) ? a.seenStage : 0;
      if (a.status === "withdrawn" && a.withdrawReason === "eligibility" && !a.seenEnd) {
        out.push({ kind: "ineligible", id: `ineligible:${st.id}:${a.id}`, applicationId: a.id, study, at: a.withdrawnAt || "" });
      } else if (a.status !== "withdrawn" && stage > seen) {
        out.push({ kind: "stage", id: `stage:${st.id}:${a.id}`, applicationId: a.id, study, stage,
          stageName: STAGES[stage] || "", at: (a.stageDates || {})[stage] || "" });
      }
    }
  }
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

/**
 * Mark one notification as seen. Only the person it belongs to may, and marking is
 * all it does — nothing about the application itself changes.
 */
async function dismissNotification({ repo, principal, params }) {
  if (!principal) throw new HttpError(401, "Sign in to dismiss a notification.");
  // "<kind>:<studyId>" for the grouped rows, "<kind>:<studyId>:<applicationId>" for the
  // rest. The study always travels with it, because applications are partitioned on it
  // and a point read without it finds nothing.
  const [kind, studyId, appId] = String(params.id || "").split(":");
  if (!["applied", "withdrew", "stage", "ineligible"].includes(kind)) throw new HttpError(404, "There's nothing by that name to dismiss.");

  // Both of the researcher's rows stand for a whole study, so clearing one clears
  // everything behind it.
  //
  // Clearing an "applied" row decides nothing: those people are still waiting and
  // still listed on the study. It only says the researcher has seen this many.
  // Marking the applications rather than the study is what makes that safe — the
  // next person to apply carries no mark, so the bell speaks up again with the new
  // count instead of staying quiet because it was dismissed once.
  if (kind === "applied" || kind === "withdrew") {
    const study = studyId && (await repo.get("studies", studyId));
    if (!study) throw new HttpError(404, "There's nothing by that name to dismiss.");
    const me = await myResearcher(repo, principal);
    if (!me || study.researcherId !== me.id) throw new HttpError(403, "That notification isn't yours.");
    const all = await repo.where("applications", "studyId", study.id);
    const pile = all.filter((a) =>
      kind === "withdrew"
        ? a.status === "withdrawn" && a.withdrawReason !== "eligibility" && !a.seenEnd
        : a.status !== "withdrawn" && (Number.isInteger(a.stage) ? a.stage : 0) === 0 && !a.seenApplied
    );
    for (const a of pile)
      await repo.upsert("applications", kind === "withdrew" ? { ...a, seenEnd: true } : { ...a, seenApplied: true });
    return ok({ id: params.id, dismissed: pile.length });
  }

  const a = appId && studyId && (await repo.get("applications", appId, studyId));
  if (!a) throw new HttpError(404, "There's nothing by that name to dismiss.");
  if (a.userId !== principal.userId) throw new HttpError(403, "That notification isn't yours.");
  if (kind === "stage") await repo.upsert("applications", { ...a, seenStage: Number.isInteger(a.stage) ? a.stage : 0 });
  else await repo.upsert("applications", { ...a, seenEnd: true });
  return ok({ id: params.id, dismissed: 1 });
}

async function pendingSupervision(repo, me) {
  const researchers = await repo.all("researchers");
  return researchers
    .filter((r) => r.id !== me.id && (r.supervising || []).some((s) => s.researcherId === me.id && s.status === "pending"))
    .map((r) => {
      const s = (r.supervising || []).find((x) => x.researcherId === me.id);
      return {
        kind: "supervision",
        id: `supervision:${r.id}`,
        from: { id: r.id, name: r.name, institution: r.institution, handle: r.handle, publicId: r.publicId, visibility: r.visibility },
        role: s.role || "PhD student",
        at: s.askedAt || "",
      };
    })
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

/**
 * Turn the DOIs a profile submitted into publication records.
 *
 * A DOI already on the profile keeps the record it has, so an ordinary save makes no
 * network calls and an outage can't wipe someone's list. Only a DOI that is new to this
 * profile is fetched, and what Crossref says is what gets stored.
 */
async function resolvePublications(dois, existing, crossref) {
  const known = new Map(((existing && existing.publications) || []).filter((p) => p.doi).map((p) => [p.doi, p]));
  const out = [], seen = new Set();
  for (const { doi } of dois) {
    if (seen.has(doi)) continue;
    seen.add(doi);
    out.push(known.has(doi) ? known.get(doi) : await crossref(doi));
  }
  return out.sort((a, b) => b.year - a.year);
}

/**
 * Resolve one DOI for the editor, so what a researcher is shown before saving is the
 * same record the server will store. A signed-in account is gate enough to keep it from
 * being an open Crossref proxy: asking for a saved profile would stop anyone adding
 * publications while first filling the form in.
 */
/**
 * A DOI turned into a publication row — but only if the paper is the caller's own.
 *
 * A publication list is a claim about who did the work, and a lookup fills one in from a
 * single line of typing. Without this check the easiest thing to put on your profile is
 * somebody else's paper. The name on the profile, and any other name they have said they
 * publish under, is matched against the author list the registry returns.
 *
 * The check runs here rather than only in the form, so it holds however the request is
 * made. Someone who has not set a profile up yet has no name to match, so they are asked
 * for one first.
 */
async function resolveDoi({ repo, principal, query, crossref = lookupDoi }) {
  needUser(principal);
  const doi = V.doi(query, "DOI");
  if (!doi) throw bad("Give a DOI, like 10.1038/s41586-020-2649-2.");
  const me = await myResearcher(repo, principal);
  const row = await crossref(doi);
  if (me) {
    const names = writingNames(me);
    if (names.length && (row.authorNames || []).length && !listsAuthor(names, row.authorNames))
      throw bad(wrongAuthorMessage(me.name, row.authorNames));
  }
  return ok(row);
}

async function putProfile({ repo, principal, body, screen, crossref = lookupDoi }) {
  needUser(principal);
  const existing = await myResearcher(repo, principal);
  const b = body || {};
  const p = {
    name: V.str(b.name, "Name", { required: true, max: 120 }),
    // Names they published under before a change of name, or under another spelling.
    // A paper added by DOI has to list one of these, so this is what stops someone who
    // has published as two people from being locked out of half their own work.
    alsoKnownAs: V.list(b.alsoKnownAs, "Other names you publish under", 6)
      .map((x) => V.str(x, "Other name", { max: 120 }))
      .filter(Boolean),
    handle: V.handle(b.handle),
    position: V.choice(b.position, "Position", POSITIONS, { required: true }),
    institution: V.str(b.institution, "Institution", { required: true, max: 160 }),
    ror: V.ror(b.ror),
    department: V.str(b.department, "Department", { max: 160 }),
    country: V.choice(b.country, "Country", COUNTRY_NAMES, { required: true }),
    field: V.choice(b.field, "Field", FIELDS, { required: true }),
    email: V.email(b.email, "Email", { required: true }),
    linkedin: V.linkedin(b.linkedin),
    scholar: V.scholar(b.scholar),
    orcid: V.orcid(b.orcid),
    bio: V.words(b.bio, "Short bio", { required: true, max: BIO_WORDS }),
    // Which of the four broad disciplines they file themselves under: it roots their
    // interest tree and groups them on the leaderboard.
    discipline: V.oneOf(b.discipline, "Discipline", DISCIPLINES, ""),
    // Public profiles are listed to visitors who are not signed in, exactly as public
    // groups are. Private is the default, because a profile is personal.
    visibility: V.oneOf(b.visibility, "Profile visibility", ["public", "private"], "private"),
    ...profileDetail(b),
    // Not part of the form: the photo is saved on its own, and editing a profile must
    // not quietly drop the one already there.
    ...(existing && existing.photo ? { photo: existing.photo } : {}),
  };
  const review = await screenFields({ Bio: p.bio }, { screen });
  const sameHandle = await repo.where("researchers", "handle", p.handle);
  if (sameHandle.some((r) => !existing || r.id !== existing.id)) throw new HttpError(409, `@${p.handle} is already taken. Choose another handle.`);
  p.supervising = await supervisionList(repo, b, existing?.id, existing?.supervising);
  p.publications = await resolvePublications(p.publications, existing, crossref);
  // Every researcher gets a permanent HLR identifier, issued once and kept for good.
  let publicId = existing?.publicId;
  if (!publicId) {
    publicId = newResearcherId();
    for (let i = 0; i < 5 && (await repo.where("researchers", "publicId", publicId)).length; i++) publicId = newResearcherId();
  }
  // A profile is only ever written over one that is already this account's. Without this
  // the merge below would quietly fold somebody else's record into theirs.
  if (existing && existing.userId !== principal.userId)
    throw new HttpError(409, "That profile belongs to another account. Sign out and back in, then try again.");
  const doc = setReview({ ...(existing || {}), ...p, publicId, id: existing?.id || newId(), userId: principal.userId, createdAt: existing?.createdAt || today(), updatedAt: today() }, review);
  // Verification vouches for a specific institution, so it lapses if the institution changes.
  if (existing?.verified && existing.institution !== p.institution) delete doc.verified;
  await repo.upsert("researchers", doc);
  // Keep the researcher details shown on their studies in step with the profile.
  if (existing) {
    for (const s of await repo.where("studies", "researcherId", doc.id)) {
      await repo.upsert("studies", { ...s, researcherName: doc.name, researcherEmail: doc.email, institution: doc.institution });
    }
  }
  return ok({ ...publicResearcher(doc), alsoKnownAs: doc.alsoKnownAs || [], supervising: doc.supervising || [] }, existing ? 200 : 201);
}

/* ---------- groups ---------- */
async function normalizeGroup(repo, b) {
  b = b || {};
  const year = new Date().getFullYear();
  const g = {
    name: V.str(b.name, "Group name", { required: true, max: 140 }),
    institution: V.str(b.institution, "Institution", { required: true, max: 160 }),
    country: V.choice(b.country, "Country", COUNTRY_NAMES, { required: true }),
    field: V.choice(b.field, "Field", FIELDS, { required: true }),
    founded: V.int(b.founded, "Year founded", { min: 1800, max: year }),
    visibility: V.oneOf(b.visibility, "Visibility", ["public", "private"], "private"),
    email: V.email(b.email, "Contact email", { required: true }),
    website: V.url(b.website, "Website"),
    ror: V.ror(b.ror),
    rorName: V.str(b.rorName, "Institution name in ROR", { max: 200 }),
    summary: V.str(b.summary, "One-line summary", { required: true, max: 180 }),
    about: V.str(b.about, "About the group", { required: true, max: 3000 }),
    focus: V.list(b.focus, "Research focus", 12).map((f) => V.str(f, "Research focus area", { max: 40 })).filter(Boolean),
    // Citations aren't typed in: they're summed from members' own figures when the page is drawn.
    grants: V.int(b.grants, "Active grants", { min: 0, max: 1000 }) ?? 0,
    publications: V.list(b.publications, "Publications", 200).map((raw, i) => {
      const p = raw || {};
      // Authors are entered one full name at a time and stored as a Harvard-style string.
      const authorNames = V.list(p.authorNames, `Publication ${i + 1} authors`, 30)
        .map((n, j) => V.str(n, `Publication ${i + 1}, author ${j + 1}`, { max: 120 }))
        .filter(Boolean);
      if (!authorNames.length) throw bad(`Publication ${i + 1} needs at least one author.`);
      return {
        title: V.str(p.title, `Publication ${i + 1} title`, { required: true, max: 300 }),
        authorNames,
        authors: harvardAuthors(authorNames),
        venue: V.str(p.venue, `Publication ${i + 1} journal or venue`, { required: true, max: 200 }),
        year: V.int(p.year, `Publication ${i + 1} year`, { min: 1900, max: year + 1, required: true }),
        url: V.url(p.url, `Publication ${i + 1} link`),
      };
    }),
    openings: V.list(b.openings, "Openings", 20).map((o, i) => ({
      type: V.oneOf(o.type, `Opening ${i + 1} type`, V.OPENING_TYPES, "Other"),
      title: V.str(o.title, `Opening ${i + 1} title`, { required: true, max: 160 }),
      detail: V.str(o.detail, `Opening ${i + 1} details`, { max: 600 }),
      deadline: V.date(o.deadline, `Opening ${i + 1} deadline`),
    })),
  };
  const seen = new Set(), members = [];
  for (const m of V.list(b.members, "Members", 100)) {
    const id = V.str(m.researcherId, "Member", { required: true, max: 64 });
    if (seen.has(id)) continue;
    if (!(await repo.get("researchers", id))) throw bad("Every member must be a registered researcher. Add them with @ and their name.");
    seen.add(id);
    members.push({ researcherId: id, role: V.str(m.role, "Member role", { max: 80 }) || "Member", canEdit: !!m.canEdit });
  }
  g.members = members;
  // Who takes the group on if the lead leaves. Nominated from the membership, so there
  // is always a named person rather than a group with nobody able to change it.
  g.deputyId = V.str(b.deputyId, "Second lead", { max: 64 }) || null;
  return g;
}

/**
 * The lead always sits in the membership with edit rights, and so does the second lead:
 * a deputy who couldn't edit the page would be no use the day they had to take over.
 * A second lead who isn't a member, or who is the lead, is not a succession at all.
 */
function ensureOwner(g, ownerId) {
  const i = g.members.findIndex((m) => m.researcherId === ownerId);
  if (i === -1) g.members.unshift({ researcherId: ownerId, role: "Group lead", canEdit: true });
  else g.members[i].canEdit = true;

  if (g.deputyId === ownerId) throw bad("The second lead has to be someone other than the lead.");
  if (g.deputyId) {
    const d = g.members.findIndex((m) => m.researcherId === g.deputyId);
    if (d === -1) throw bad("The second lead has to be a member of the group. Add them to the members first.");
    g.members[d].canEdit = true;
  }
  return g;
}

/**
 * Work out what becomes of the groups a researcher leads when they go. Returns the
 * handovers to apply, or the groups that can't be handed over because no second lead was
 * ever named. Nothing is written here, so the refusal happens before any change does.
 */
async function succession(repo, ownerId) {
  const handovers = [], stuck = [];
  for (const g of await repo.where("groups", "ownerId", ownerId)) {
    const heir = g.deputyId && g.deputyId !== ownerId && (g.members || []).some((m) => m.researcherId === g.deputyId)
      ? await repo.get("researchers", g.deputyId)
      : null;
    if (heir) handovers.push({ group: g, heirId: heir.id });
    else stuck.push(g);
  }
  return { handovers, stuck };
}

/** Hand one group to its second lead, who becomes the lead and names their own in turn. */
function handOver(g, heirId, leavingId) {
  const members = (g.members || [])
    .filter((m) => m.researcherId !== leavingId)
    .map((m) => (m.researcherId === heirId ? { ...m, canEdit: true, role: /second lead|member/i.test(m.role || "") ? "Group lead" : m.role } : m));
  return { ...g, ownerId: heirId, deputyId: null, members, updatedAt: today() };
}
async function createGroup({ repo, principal, body, screen }) {
  const me = await needResearcher(repo, principal);
  if (!me.verified) throw new HttpError(403, "Verify your institution email before creating a research group. Until then your account is view-only.");
  if (!me.idVerified) throw new HttpError(403, ID_REQUIRED);
  const g = ensureOwner(await normalizeGroup(repo, body), me.id);
  const review = await screenFields({ "Group name": g.name, "One-line summary": g.summary, "About the group": g.about }, { screen });
  // Permanent public identifier, minted once and never reissued.
  let publicId = newGroupId();
  for (let i = 0; i < 5 && (await repo.where("groups", "publicId", publicId)).length; i++) publicId = newGroupId();
  const doc = setReview({ ...g, id: newId(), publicId, ownerId: me.id, createdAt: today(), updatedAt: today() }, review);
  delete doc.citations;
  await repo.upsert("groups", doc);
  return ok(doc, 201);
}
async function updateGroup({ repo, principal, body, params, screen }) {
  const me = await needResearcher(repo, principal);
  if (!me.verified) throw new HttpError(403, "Verify your institution email before editing a research group. Until then your account is view-only.");
  if (!me.idVerified) throw new HttpError(403, ID_REQUIRED);
  const existing = await repo.get("groups", params.id);
  if (!existing) throw new HttpError(404, "That group doesn't exist.");
  if (!canEditGroup(existing, me.id)) throw new HttpError(403, "Only the group's owner and members with edit access can change this page.");
  const raw = await normalizeGroup(repo, body);
  // Naming a successor is the lead's decision, not something any editor can change.
  if (existing.ownerId !== me.id) raw.deputyId = existing.deputyId || null;
  const g = ensureOwner(raw, existing.ownerId);
  const isLead = existing.ownerId === me.id || (existing.members || []).some((m) => m.researcherId === me.id && /lead/i.test(m.role || ""));
  if (!isLead) g.visibility = existing.visibility || "private";
  const review = await screenFields({ "Group name": g.name, "One-line summary": g.summary, "About the group": g.about }, { screen });
  const doc = setReview({ ...g, id: existing.id, publicId: existing.publicId || newGroupId(), ownerId: existing.ownerId, createdAt: existing.createdAt, updatedAt: today() }, review);
  delete doc.citations;
  await repo.upsert("groups", doc);
  return ok(doc);
}
async function deleteGroup({ repo, principal, params }) {
  const me = await needResearcher(repo, principal);
  const existing = await repo.get("groups", params.id);
  if (!existing) return ok({ deleted: true });
  if (existing.ownerId !== me.id) throw new HttpError(403, "Only the person who created the group can delete it.");
  for (const s of await repo.where("studies", "groupId", existing.id)) await repo.upsert("studies", { ...s, groupId: "" });
  await repo.remove("groups", existing.id);
  return ok({ deleted: true });
}

/* ---------- studies ---------- */
// The study timeline, in the order it happens. Each date must not come before the one before it.
const TIMELINE = [
  ["eligibilityStart", "Eligibility window opens"],
  ["eligibilityEnd", "Eligibility window closes"],
  ["experimentStart", "Experiment starts"],
  ["experimentEnd", "Experiment ends"],
  ["validationEnd", "Validation complete by"],
  ["endDate", "Study ends on"],
];
function timelineOf(b) {
  const out = {};
  for (const [k, label] of TIMELINE) {
    out[k] = V.date(b[k], label);
    if (!out[k]) throw bad(`${label} is required.`);
  }
  for (let i = 1; i < TIMELINE.length; i++) {
    const [k, label] = TIMELINE[i];
    const [pk, plabel] = TIMELINE[i - 1];
    if (out[k] < out[pk]) throw bad(`${label} can't be before ${plabel.toLowerCase()}.`);
  }
  if (out.endDate < today()) throw bad("The study end date can't be in the past.");
  return out;
}

// Once a study is posted its money is committed and participants are counting on the end date,
// so these are fixed. Everything else about the study stays editable.
/**
 * What a posted study may no longer change.
 *
 * The reward is a promise: somebody applied because the study said £8, and it has to
 * still say £8 when they finish. The dates are the same kind of promise.
 *
 * The number of places is not on this list any more. Places are charged as they are
 * taken rather than paid for up front, so opening more costs nothing until somebody
 * takes one — and a researcher who is recruiting well should not have to post a second
 * study to carry on. Taking places away is handled separately, because the only ones
 * that cannot go are the ones already spoken for.
 */
const LOCKED = [
  ["endDate", "the study end date", "date"],
  ["validationEnd", "the validation date", "date"],
  ["rewardEach", "the reward for each participant", "money"],
];
const sameValue = (type, a, b) => (type === "date" ? String(a) === String(b) : Math.abs(Number(a) - Number(b)) < 0.005);

async function normalizeStudy(repo, me, b) {
  b = b || {};
  const timeline = timelineOf(b);
  const s = {
    title: V.str(b.title, "Study title", { required: true, max: 160 }),
    field: V.choice(b.field, "Field", FIELDS) || me.field,
    country: V.choice(b.country, "Country", COUNTRY_NAMES) || me.country,
    format: V.oneOf(b.format, "Format", V.FORMATS, "Online"),
    duration: V.str(b.duration, "Time needed", { max: 120 }),
    description: V.str(b.description, "What's involved", { required: true, max: 2000 }),
    criteria: V.str(b.criteria, "Who can take part", { required: true, max: 400 }),
    // The same thing again in fields, so it can be counted and acted on. The prose
    // above stays, because it carries what no list can.
    eligibility: EL.normalizeEligibility(b.eligibility, COUNTRY_NAMES),
    groupId: V.str(b.groupId, "Group", { max: 64 }),
    // One of ours or nothing. The card draws whatever this names, so an id we do not
    // recognise is dropped rather than stored and drawn later.
    cover: isCover(b.cover) ? String(b.cover) : "",
    closesAt: V.date(b.closesAt, "Closing date"),
    // Not asked for any more. A study costs what its places cost, and each place is
    // charged as it is taken, so there is nothing for a researcher to work out and
    // nothing to get wrong. Kept on the record as what the study commits to at most.
    budget: 0,
    participantsWanted: V.int(b.participantsWanted, "Participants needed", { min: 1, max: 10000, required: true }),
    rewardEach: V.money(b.rewardEach, "Reward for each participant", { min: 0.01, max: 100000, required: true }),
    ...timeline,
  };
  s.budget = feeBreakdown(s.participantsWanted, s.rewardEach).total;
  if (!s.closesAt) throw bad("Closing date is required.");
  const max = new Date(); max.setFullYear(max.getFullYear() + 1);
  if (s.closesAt < today()) throw bad("Closing date can't be in the past.");
  if (s.closesAt > max.toISOString().slice(0, 10)) throw bad("Closing date must be within a year.");
  if (s.groupId) {
    const g = await repo.get("groups", s.groupId);
    if (!g || !(g.members || []).some((m) => m.researcherId === me.id)) throw bad("You can only link a study to a group you're a member of.");
  }
  return { ...s, researcherId: me.id, researcherName: me.name, researcherEmail: me.email, institution: me.institution };
}
/**
 * What this study could expect to recruit, answered while it is still being written.
 *
 * It reads every participant to count them and returns nothing but totals: a
 * researcher learns how many people could apply, never who they are. A POST because
 * the answer is computed from a form that is still being filled in, not addressed by
 * a URL — and because the question carries more than the one query parameter the
 * hosts pass through.
 */
async function studyForecast({ repo, principal, body }) {
  const me = await needResearcher(repo, principal);
  const b = body || {};
  const [participants, studies, applications] = await Promise.all([
    repo.all("participants"),
    repo.all("studies"),
    repo.all("applications"),
  ]);
  return ok(
    forecast({
      want: b.participantsWanted,
      field: V.choice(b.field, "Field", FIELDS) || me.field,
      country: V.choice(b.country, "Country", COUNTRY_NAMES) || me.country,
      format: V.oneOf(b.format, "Format", V.FORMATS, "Online"),
      eligibility: EL.normalizeEligibility(b.eligibility, COUNTRY_NAMES),
      // Applying needs a confirmed address and a verified identity, so anybody
      // without both is not a prospect however well they fit the study. The rest is
      // what the criteria are measured against — counted, never listed.
      participants: participants.map((p) => ({
        ready: emailConfirmed(p) && !!p.idVerified,
        age: p.age, country: p.country, languages: p.languages,
        employment: p.employment, education: p.education, sex: p.sex,
      })),
      studies: studies.map((s) => ({ id: s.id, field: s.field, participantsWanted: s.participantsWanted })),
      applications: applications.map((a) => ({ studyId: a.studyId })),
    })
  );
}

async function createStudy({ repo, principal, body, screen }) {
  const me = await needResearcher(repo, principal);
  if (!me.verified) throw new HttpError(403, "Verify your institution email before posting a study. Participants only see studies from verified researchers.");
  if (!me.idVerified) throw new HttpError(403, ID_REQUIRED);
  const s = await normalizeStudy(repo, me, body);
  const doc = setReview({ ...s, id: newId(), postedAt: today() }, await screenFields(studyText(s), { screen }));
  await repo.upsert("studies", doc);
  return ok(doc, 201);
}
async function updateStudy({ repo, principal, body, params, screen }) {
  const me = await needResearcher(repo, principal);
  if (!me.verified || !me.idVerified) throw new HttpError(403, "Verify your institution email and identity before changing a study. Until then your account is view-only.");
  const existing = await repo.get("studies", params.id);
  if (!existing) throw new HttpError(404, "That study doesn't exist.");
  if (existing.researcherId !== me.id) throw new HttpError(403, "Only the researcher who posted this study can change it.");
  const asked = { ...(body || {}) };
  for (const [k, label, type] of LOCKED) {
    if (asked[k] != null && asked[k] !== "" && existing[k] != null && !sameValue(type, asked[k], existing[k]))
      throw bad(`You can't change ${label} once a study is posted, because participants and their payments depend on it.`);
    if (existing[k] != null) asked[k] = existing[k];
  }
  // Places can be opened freely, because an empty place costs nothing until somebody
  // takes it. The ones already taken cannot be closed: somebody is in the middle of
  // the study on the strength of one.
  const taken = studyMoney(await repo.where("ledger", "studyId", existing.id), existing).taken;
  const wanted = Math.floor(Number(asked.participantsWanted));
  if (Number.isFinite(wanted) && wanted < taken)
    throw bad(
      `${taken} ${taken === 1 ? "person has" : "people have"} already started this study, so you can't set it to fewer than ${taken} ${taken === 1 ? "place" : "places"}.`
    );

  const s = await normalizeStudy(repo, me, asked);
  const doc = setReview({ ...s, id: existing.id, postedAt: existing.postedAt }, await screenFields(studyText(s), { screen }));
  await repo.upsert("studies", doc);
  return ok(doc);
}

/**
 * Where a study's money stands. Only the researcher who posted it may look: it is
 * their spending, and nobody else's business.
 */
async function studyMoneyView({ repo, principal, params }) {
  const me = await needResearcher(repo, principal);
  const study = await repo.get("studies", params.id);
  if (!study) throw new HttpError(404, "That study doesn't exist.");
  if (study.researcherId !== me.id) throw new HttpError(403, "Only the researcher who posted this study can see what it has spent.");
  const book = await repo.where("ledger", "studyId", study.id);
  return ok({
    ...studyMoney(book, study),
    // The entries themselves, newest first, so the figures above can be checked
    // rather than taken on trust.
    entries: book
      .map(({ kind, reward, fee, at, note }) => ({ kind, reward, fee, at, note }))
      .sort((a, b) => String(b.at).localeCompare(String(a.at))),
  });
}

async function deleteStudy({ repo, principal, params }) {
  const me = await needResearcher(repo, principal);
  const existing = await repo.get("studies", params.id);
  if (!existing) return ok({ deleted: true });
  if (existing.researcherId !== me.id) throw new HttpError(403, "Only the researcher who posted this study can remove it.");
  for (const a of await repo.where("applications", "studyId", existing.id)) await repo.remove("applications", a.id, a.studyId);
  await repo.remove("studies", existing.id);
  return ok({ deleted: true });
}
async function studyApplicants({ repo, principal, params }) {
  const me = await needResearcher(repo, principal);
  const s = await repo.get("studies", params.id);
  if (!s) throw new HttpError(404, "That study doesn't exist.");
  if (s.researcherId !== me.id) throw new HttpError(403, "Only the researcher running this study can see its applicants.");
  const apps = await repo.where("applications", "studyId", s.id);
  const summaries = ratingSummaries(await repo.all("applications"));
  const rows = apps.map(({ userId, rating, ...a }) => ({
    ...a,
    status: a.status || "active",
    // Other researchers' feedback is reduced to a score and a count. Comments stay with whoever wrote them.
    ratingSummary: summaries.get(participantKey({ userId, email: a.email })) || { count: 0, average: null },
    rating: rating && rating.researcherId === me.id ? { stars: rating.stars, attended: rating.attended, comment: rating.comment, ratedAt: rating.ratedAt } : null,
  }));
  return ok(rows.map((r) => ({ ...r, stage: Number.isInteger(r.stage) ? r.stage : 0 })).sort((a, b) => String(b.date).localeCompare(String(a.date))));
}

/* ---------- institution lookup ---------- */
/** Searches the Research Organization Registry so a group can attach its institution's ROR ID. */
// Looking a university up in the public registry is part of filling the form in, so it
// only needs a signed-in account. Asking for a saved profile first made setting one up
// impossible: the institution is a required field, and you cannot pick one until the
// profile exists, which it cannot until the field is filled.
/**
 * Fetching JSON from a public registry.
 *
 * Named and given a timeout because the alternative — an inline fetch — leaves a request
 * to somebody else's server able to hold a function open until the platform kills it. The
 * User-Agent says who is calling, which is what registries ask of anyone using them
 * without a key.
 *
 * The preview server passes its own stand-in for this, which is why its absence was
 * invisible until a deployment tried to use it.
 */
async function defaultHttp(url, ms = 8000) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try {
    const res = await fetch(url, {
      signal: stop.signal,
      headers: { Accept: "application/json", "User-Agent": "HumAIn Labs (https://humainlabs.ai)" },
    });
    if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function rorSearch({ repo, principal, params, query, http = defaultHttp }) {
  needUser(principal);
  const q = V.str(query ?? params?.q, "Search", { required: true, max: 120 });
  let data;
  try { data = await http(`https://api.ror.org/v2/organizations?query=${encodeURIComponent(q)}`); }
  catch (e) { throw new HttpError(502, "Couldn't reach the ROR registry just now. Try again in a moment."); }
  const pick = (org) => {
    const names = org.names || [];
    const display = names.find((n) => (n.types || []).includes("ror_display")) || names[0] || {};
    const loc = (org.locations || [])[0] || {};
    return {
      ror: String(org.id || "").replace(/^https?:\/\/ror\.org\//, ""),
      name: display.value || "",
      country: loc.geonames_details?.country_name || "",
      city: loc.geonames_details?.name || "",
    };
  };
  return ok({ results: (data.items || []).slice(0, 6).map(pick).filter((x) => x.ror && x.name) });
}

/* ---------- publication stats ---------- */
/**
 * Refreshing the published record.
 *
 * The figures are worked out here from the papers on the profile, not fetched from an
 * author-level service. Crossref is asked only for the one field that moves — how many
 * times each DOI has been cited — and the rest is arithmetic. That keeps the whole
 * published record on a single free source with no key and no quota, and means every
 * researcher here is measured the same way, which is what the comparison bars rest on.
 *
 * It also means the figures describe the papers a researcher has listed rather than a
 * whole career. That is the honest reading of what the platform can see, and the profile
 * says as much next to them.
 *
 * Google Scholar has no API and forbids automated access, so a researcher's Scholar
 * profile is shown as a link only.
 */
function hIndexOf(counts) {
  // The largest h where h papers have at least h citations each.
  const desc = [...counts].sort((x, y) => y - x);
  let h = 0;
  while (h < desc.length && desc[h] >= h + 1) h++;
  return h;
}

async function fetchScholar({ repo, principal, body, counts = citationCounts, now = Date.now() }) {
  const me = await needResearcher(repo, principal);
  // The ORCID stays on the profile as an identifier and a link; nothing is fetched from it.
  const orcid = V.orcid(body?.orcid ?? me.orcid);
  const pubs = me.publications || [];
  if (!pubs.length) throw bad("Add a publication by DOI first — the figures are worked out from the papers on your profile.");

  let fresh;
  try {
    fresh = await counts(pubs.map((p) => p.doi));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, "Couldn't reach Crossref just now. Try again in a moment.");
  }

  const at = today(now);
  // Counts that came back are updated and stamped; a DOI Crossref didn't answer for keeps
  // the number it had, rather than dropping to zero.
  const publications = pubs.map((p) => {
    const got = fresh.get(String(p.doi || "").toLowerCase());
    return typeof got === "number" ? { ...p, citations: got, citedAt: at } : p;
  });

  const cites = publications.map((p) => (typeof p.citations === "number" ? p.citations : 0));
  const thisYear = new Date(now).getUTCFullYear();
  const metrics = {
    source: "Crossref",
    scope: "listed",
    works: publications.length,
    citations: cites.reduce((t, n) => t + n, 0),
    hIndex: hIndexOf(cites),
    i10: cites.filter((n) => n >= 10).length,
    recentWorks: publications.filter((p) => Number(p.year) >= thisYear - 2).length,
    updatedAt: at,
  };

  const doc = { ...me, ...(orcid ? { orcid } : {}), publications, metrics };
  await repo.upsert("researchers", doc);
  return ok(publicResearcher(doc));
}

/* ---------- verification ---------- */
const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "hotmail.co.uk", "live.com", "live.co.uk", "msn.com", "yahoo.com", "yahoo.co.uk", "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.de", "mail.com", "yandex.com", "yandex.ru", "qq.com", "163.com", "zoho.com"]);
const CODE_TTL_MS = 15 * 60 * 1000, RESEND_MS = 60 * 1000, MAX_ATTEMPTS = 5;
const hashCode = (code, salt) => crypto.createHash("sha256").update(`${salt}:${code}`).digest("hex");

async function verifyStart({ repo, principal, body, mailer, now = Date.now() }) {
  const me = await needResearcher(repo, principal);
  const email = V.email(body?.email, "Institution email", { required: true }).toLowerCase();
  const domain = email.split("@")[1];
  if (FREE_MAIL.has(domain)) throw bad("Use your institution's email address, not a personal one like Gmail or Outlook.");
  const pending = me.verification;
  if (pending?.sentAt && now - pending.sentAt < RESEND_MS) throw new HttpError(429, "A code was sent less than a minute ago. Check your inbox, or try again shortly.");
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  const salt = crypto.randomBytes(8).toString("hex");
  await repo.upsert("researchers", { ...me, verification: { email, domain, salt, codeHash: hashCode(code, salt), sentAt: now, expiresAt: now + CODE_TTL_MS, attempts: 0 } });
  if (mailer) {
    await mailer.send({
      to: email,
      subject: "Your HumAIn Labs verification code",
      text: `Your HumAIn Labs verification code is ${code}. It expires in 15 minutes.\n\nIf you didn't ask for this, you can ignore this email.`,
    });
    return ok({ sent: true, email });
  }
  // No email service configured (local development only): hand the code back so the flow can be tested.
  if (process.env.DEV_SHOW_CODES === "1") return ok({ sent: false, email, devCode: code });
  throw new HttpError(503, "We can't send email at the moment, so we can't send you a code. Try again later, or get in touch.");
}

async function verifyConfirm({ repo, principal, body, now = Date.now() }) {
  const me = await needResearcher(repo, principal);
  const v = me.verification;
  if (!v) throw bad("Ask for a verification code first.");
  if (now > v.expiresAt) throw bad("That code has expired. Ask for a new one.");
  if (v.attempts >= MAX_ATTEMPTS) throw new HttpError(429, "Too many wrong codes. Ask for a new one.");
  const code = V.str(body?.code, "Code", { required: true, max: 10 }).replace(/\s/g, "");
  if (hashCode(code, v.salt) !== v.codeHash) {
    await repo.upsert("researchers", { ...me, verification: { ...v, attempts: v.attempts + 1 } });
    throw bad(`That code isn't right. ${MAX_ATTEMPTS - v.attempts - 1} tries left.`);
  }
  const { verification, ...rest } = me;
  const doc = { ...rest, verified: { method: "institution-email", domain: v.domain, at: new Date(now).toISOString().slice(0, 10) } };
  await repo.upsert("researchers", doc);
  return ok(publicResearcher(doc));
}

/* ---------- applications ---------- */
async function apply({ repo, principal, body }) {
  needUser(principal);
  const b = body || {};
  const studyId = V.str(b.studyId, "Study", { required: true, max: 64 });
  const study = await repo.get("studies", studyId);
  if (!study) throw new HttpError(404, "That study isn't open any more.");
  const owner = await repo.get("researchers", study.researcherId);
  if (!owner?.verified) throw new HttpError(404, "That study isn't open any more.");
  if (!isOpen(study)) throw new HttpError(410, "This study has closed and isn't taking applications any more.");
  if (b.consent !== true) throw bad("You need to agree to be contacted about this study.");
  if (await myResearcher(repo, principal)) throw new HttpError(403, "Researcher accounts can't apply to studies. Sign in with a separate participant account to take part.");
  // Name, email, age and country come from the participant profile, so they are entered once, not per study.
  const profile = await repo.get("participants", participantId(principal.userId));
  if (!profile) throw new HttpError(412, "Set up your participant profile first. You only do this once, then you can apply to any study.");
  if (!emailConfirmed(profile)) throw new HttpError(403, "Confirm your email address before you apply. You can send the code from your details page.");
  if (!profile.idVerified) throw new HttpError(403, ID_REQUIRED);
  // The study's own criteria. Somebody who has not filled in what it screens on is
  // told what to add rather than simply refused, because that is a profile they can
  // fix in a minute — and the same wording serves both cases.
  const fit = EL.matchParticipant(profile, study.eligibility);
  if (fit.verdict !== "yes") throw new HttpError(403, fit.why);
  const mine = await repo.where("applications", "userId", principal.userId);
  if (mine.some((a) => a.studyId === studyId)) throw new HttpError(409, "You've already applied to this study.");
  const doc = {
    id: newId(), studyId, userId: principal.userId,
    name: profile.name, email: profile.email, age: String(profile.age), country: profile.country,
    notes: V.str(b.notes, "Notes", { max: 1000 }),
    date: today(),
    status: "active",
  };
  await repo.upsert("applications", doc);
  const { userId, ...out } = doc;
  return ok(out, 201);
}
async function myApplications({ repo, principal }) {
  needUser(principal);
  const mine = await repo.where("applications", "userId", principal.userId);
  // Ratings are for researchers only, so they never come back to the participant.
  return ok(mine.map(({ userId, rating, ...a }) => ({ status: "active", stage: 0, ...a })));
}

/* ---------- participant profile ---------- */
// Set up once after signing in. Applications copy these details, so nobody retypes them for each study.
async function putParticipant({ repo, principal, body }) {
  needUser(principal);
  if (await myResearcher(repo, principal)) throw new HttpError(403, "Researcher accounts don't take part in studies, so they don't need a participant profile.");
  const b = body || {};
  const id = participantId(principal.userId);
  const existing = await repo.get("participants", id);
  const doc = {
    ...(existing || {}),
    id, userId: principal.userId,
    name: V.str(b.name, "Full name", { required: true, max: 120 }),
    email: V.email(b.email, "Email", { required: true }),
    // Eighteen, not sixteen.
    //
    // Rewards are paid through Stripe, which will not send money to someone without
    // verifying who they are, and that floor is eighteen here. A sixteen-year-old could
    // take part in a paid study and earn a reward they could never withdraw — money
    // promised to a child that the platform had no way to hand over. One age for taking
    // part and another for being paid is not a rule anybody could have guessed from the
    // site, so there is one age.
    age: V.int(b.age, "Age", { min: 18, max: 120, required: true }),
    country: V.choice(b.country, "Country", COUNTRY_NAMES, { required: true }),
    // What studies screen on. All optional: a blank answer means we do not know,
    // which is treated differently from not qualifying, and "Prefer not to say" is
    // an answer we keep and honour rather than a blank.
    languages: EL.normalizeEligibility({ languages: b.languages }).languages,
    employment: V.oneOf(b.employment, "Employment", EL.EMPLOYMENT, "") || "",
    education: V.oneOf(b.education, "Education", EL.EDUCATION, "") || "",
    sex: V.oneOf(b.sex, "Sex", EL.SEX, "") || "",
    createdAt: existing?.createdAt || today(),
    updatedAt: today(),
  };
  // A changed address has to be confirmed again before applying.
  if (existing && existing.email.toLowerCase() !== doc.email.toLowerCase()) { delete doc.emailVerified; delete doc.emailCode; }
  await repo.upsert("participants", doc);
  return ok(publicParticipant(doc), existing ? 200 : 201);
}

const emailConfirmed = (p) => !!p?.emailVerified && p.emailVerified.email.toLowerCase() === String(p.email).toLowerCase();

// Sends a 6-digit code to the participant's address, the same way institution verification does.
async function participantEmailStart({ repo, principal, mailer, now = Date.now() }) {
  needUser(principal);
  const p = await repo.get("participants", participantId(principal.userId));
  if (!p) throw new HttpError(404, "Set up your details first.");
  if (emailConfirmed(p)) return ok({ verified: true });
  if (p.emailCode?.sentAt && now - p.emailCode.sentAt < RESEND_MS) throw new HttpError(429, "A code was sent less than a minute ago. Check your inbox, or try again shortly.");
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  const salt = crypto.randomBytes(8).toString("hex");
  await repo.upsert("participants", { ...p, emailCode: { email: p.email, salt, codeHash: hashCode(code, salt), sentAt: now, expiresAt: now + CODE_TTL_MS, attempts: 0 } });
  if (mailer) {
    await mailer.send({
      to: p.email,
      subject: "Confirm your HumAIn Labs email",
      text: `Your HumAIn Labs confirmation code is ${code}. It expires in 15 minutes.\n\nIf you didn't ask for this, you can ignore this email.`,
    });
    return ok({ sent: true, email: p.email });
  }
  if (process.env.DEV_SHOW_CODES === "1") return ok({ sent: false, email: p.email, devCode: code });
  throw new HttpError(503, "Email isn't set up on this server yet, so codes can't be sent.");
}

async function participantEmailConfirm({ repo, principal, body, now = Date.now() }) {
  needUser(principal);
  const p = await repo.get("participants", participantId(principal.userId));
  const c = p?.emailCode;
  if (!c) throw bad("Ask for a confirmation code first.");
  if (c.email.toLowerCase() !== String(p.email).toLowerCase()) throw bad("Your email has changed. Ask for a new code.");
  if (now > c.expiresAt) throw bad("That code has expired. Ask for a new one.");
  if (c.attempts >= MAX_ATTEMPTS) throw new HttpError(429, "Too many wrong codes. Ask for a new one.");
  const code = V.str(body?.code, "Code", { required: true, max: 10 }).replace(/\s/g, "");
  if (hashCode(code, c.salt) !== c.codeHash) {
    await repo.upsert("participants", { ...p, emailCode: { ...c, attempts: c.attempts + 1 } });
    throw bad(`That code isn't right. ${MAX_ATTEMPTS - c.attempts - 1} tries left.`);
  }
  const { emailCode, ...rest } = p;
  const doc = { ...rest, emailVerified: { email: p.email, at: today(now) } };
  await repo.upsert("participants", doc);
  return ok(publicParticipant(doc));
}

// Participant: removes their applications and their details.
/**
 * Everything this account left behind as a participant: the details, every application,
 * and the roadmap votes, which are keyed to the user and would otherwise outlive the
 * account that cast them.
 */
async function deleteParticipant({ repo, principal }) {
  needUser(principal);
  for (const a of await repo.where("applications", "userId", principal.userId)) await repo.remove("applications", a.id, a.studyId);
  await repo.remove("participants", participantId(principal.userId));
  await forgetVotes(repo, principal);
  await forgetAccount(repo, principal);
  return ok({ deleted: true });
}

/**
 * Once nothing of theirs is left, the login goes with it.
 *
 * Both deletion screens promise the person can register again with the same address, and
 * the account record is what that promise runs into: the profile goes, the email stays
 * taken, and registering again is refused by an account nothing is attached to any more.
 *
 * An account that still has the other kind of profile on it is left alone, because the
 * person has not finished with it — deleting a researcher profile is not a reason to
 * take away a participant's applications. A Microsoft or GitHub sign-in has no record
 * here to remove; their identity is the provider's, and deleting it is not ours to do.
 */
async function forgetAccount(repo, principal) {
  if (!principal || principal.provider !== "password") return;
  const id = A.accountIdFrom(principal.userId);
  if (!id) return;
  const [researcher] = await repo.where("researchers", "userId", principal.userId);
  if (researcher) return;
  if (await repo.get("participants", participantId(principal.userId))) return;
  await repo.remove("accounts", id);
}

/**
 * Closing an account outright, for somebody who has no profile to delete.
 *
 * The profile screens are the usual way out, and they now take the login with them. This
 * is for the case they leave behind: a sign-in with nothing attached to it, either
 * because the person never finished setting a profile up or because they deleted one
 * before the deletion took the account too. Without this they cannot register again with
 * their own address and cannot clear it themselves either.
 *
 * Anything of theirs is removed first, through the same handlers the profile screens use,
 * so the care those take — groups passed on, endorsements withdrawn, applications closed
 * — is not quietly skipped by going out through a different door.
 */
/**
 * Everything the site holds about whoever is asking, in one file.
 *
 * UK GDPR gives people the right to see their own data (Article 15) and to take it
 * elsewhere in a usable form (Article 20). Deleting an account was already handled;
 * this is the other half, and JSON satisfies "structured, commonly used and
 * machine-readable" without anybody having to build an export pipeline.
 *
 * It returns what is held about *them*: their account, their profiles, their own
 * applications, and the money lines that belong to those applications. It does not
 * return other people's records — a researcher's export lists their studies and the
 * applications to them, because those are their records too, but a participant's
 * export never names another participant.
 */
async function exportMyData({ repo, principal, now = Date.now() }) {
  needUser(principal);
  const out = {
    exportedAt: new Date(now).toISOString(),
    about: "Everything HumAIn Labs holds about you. Passwords and verification codes are left out: the first is stored only as a hash that cannot be read back, and the second is short-lived and of no use to you.",
    account: null,
    researcherProfile: null,
    participantProfile: null,
    applications: [],
    studies: [],
    payments: [],
  };

  if (principal.provider === "password") {
    const acc = await repo.get("accounts", A.accountIdFrom(principal.userId));
    if (acc) {
      const { password, sessions, ...rest } = acc;
      out.account = rest;
    }
  } else {
    out.account = { provider: principal.provider, signedInAs: principal.details };
  }

  const me = await myResearcher(repo, principal);
  if (me) {
    out.researcherProfile = me;
    out.studies = await repo.where("studies", "researcherId", me.id);
    for (const st of out.studies) {
      // A researcher's own studies: who applied and what each place cost them.
      out.applications.push(...(await repo.where("applications", "studyId", st.id)));
      out.payments.push(...(await repo.where("ledger", "studyId", st.id)));
    }
  }

  const p = await myParticipant(repo, principal);
  if (p) {
    out.participantProfile = publicParticipant(p);
    const mine = await repo.where("applications", "userId", principal.userId);
    out.applications.push(...mine);
    // Only the lines about this person's own places, not the whole study's books.
    for (const a of mine) {
      const book = await repo.where("ledger", "studyId", a.studyId);
      out.payments.push(...book.filter((e) => e.applicationId === a.id));
    }
  }

  const photo = await repo.get("photos", principal.userId);
  if (photo) out.profilePhoto = { present: true, type: photo.type || "", note: "The image itself is on your profile page." };

  return ok(out);
}

async function deleteAccount({ repo, principal }) {
  needUser(principal);
  if (principal.provider !== "password")
    throw new HttpError(409, "This account signs in through Microsoft or GitHub, so there's nothing here to close. Delete your profile, and remove our access from your provider.");
  const [researcher] = await repo.where("researchers", "userId", principal.userId);
  if (researcher) await deleteResearcherProfile({ repo, principal });
  if (await repo.get("participants", participantId(principal.userId))) await deleteParticipant({ repo, principal });
  await forgetVotes(repo, principal);
  await repo.remove("accounts", A.accountIdFrom(principal.userId));
  return ok({ deleted: true });
}

/** Take this account's roadmap votes out of every item they voted on. */
async function forgetVotes(repo, principal) {
  const voter = voterKey(principal);
  if (!voter) return;
  for (const id of VOTE_IDS) {
    const doc = await repo.get("votes", id);
    if (!doc || !doc.voters || !(voter in doc.voters)) continue;
    const voters = { ...doc.voters };
    delete voters[voter];
    await repo.upsert("votes", { ...doc, voters });
  }
}

/* ---------- profile photo ---------- */
/**
 * A photo lives in its own container, not on the profile. The directory ships every
 * profile in one payload, and a picture is several times the size of the record it would
 * ride on; kept apart, it is fetched only for the faces actually on screen.
 */
const PHOTO_TYPES = ["image/webp", "image/jpeg", "image/png"];
const PHOTO_MAX = 220 * 1024; // decoded bytes; the browser sends a square ~256px re-encode

/** Read a data URI, or say precisely what is wrong with it. */
function photoFrom(value) {
  const raw = String(value || "").trim();
  const m = /^data:([a-z/+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(raw);
  if (!m) throw bad("That photo could not be read. Choose a PNG, JPEG or WebP image.");
  const [, type, b64] = m;
  if (!PHOTO_TYPES.includes(type.toLowerCase())) throw bad("A photo has to be a PNG, JPEG or WebP image.");
  const bytes = Buffer.from(b64.replace(/\s+/g, ""), "base64");
  if (!bytes.length) throw bad("That photo came through empty. Try choosing it again.");
  if (bytes.length > PHOTO_MAX) throw bad(`That photo is ${Math.round(bytes.length / 1024)}KB. Photos have to be under ${Math.round(PHOTO_MAX / 1024)}KB.`);
  // The declared type has to match what the bytes actually are, or a profile could serve
  // something else from an image tag.
  const sig = bytes.subarray(0, 12);
  const isPng = sig[0] === 0x89 && sig[1] === 0x50 && sig[2] === 0x4e && sig[3] === 0x47;
  const isJpeg = sig[0] === 0xff && sig[1] === 0xd8 && sig[2] === 0xff;
  const isWebp = sig.subarray(0, 4).toString("ascii") === "RIFF" && sig.subarray(8, 12).toString("ascii") === "WEBP";
  const actual = isPng ? "image/png" : isJpeg ? "image/jpeg" : isWebp ? "image/webp" : null;
  if (!actual || actual !== type.toLowerCase()) throw bad("That file is not the kind of image it claims to be.");
  return { dataUri: `data:${actual};base64,${bytes.toString("base64")}`, bytes: bytes.length };
}

/** Put a photo on your own profile, replacing any you already had. */
async function putPhoto({ repo, principal, body }) {
  const me = await needResearcher(repo, principal);
  const { dataUri, bytes } = photoFrom((body || {}).photo);
  const at = today();
  await repo.upsert("photos", { id: me.id, dataUri, bytes, updatedAt: at });
  // The profile carries only the fact that there is one, so lists know whether to ask.
  await repo.upsert("researchers", { ...me, photo: { at }, updatedAt: at });
  return ok({ photo: { at } });
}

/** Take it off again; the profile falls back to its initials. */
async function deletePhoto({ repo, principal }) {
  const me = await needResearcher(repo, principal);
  await repo.remove("photos", me.id, me.id);
  const { photo, ...rest } = me;
  await repo.upsert("researchers", { ...rest, updatedAt: today() });
  return ok({ deleted: true });
}

/**
 * Serve one. A photo is as visible as the profile it belongs to: a private profile's
 * picture is for signed-in researchers, exactly as the rest of that profile is.
 */
async function getPhoto({ repo, principal, params }) {
  const key = String((params || {}).id || "");
  const [byPublic, byId] = await Promise.all([repo.where("researchers", "publicId", key), repo.get("researchers", key, key)]);
  const r = byPublic[0] || byId;
  if (!r) throw new HttpError(404, "No such profile.");
  if (r.visibility !== "public") {
    const me = principal && (await repo.where("researchers", "userId", principal.userId))[0];
    if (!me) throw new HttpError(403, "That profile is not public.");
  }
  const doc = await repo.get("photos", r.id, r.id);
  if (!doc) throw new HttpError(404, "That profile has no photo.");
  return ok({ photo: doc.dataUri, at: doc.updatedAt });
}

// Researcher: groups they created must be deleted first, since other people are members of them.
// Their studies go too, with the applications to those studies.
async function deleteResearcherProfile({ repo, principal }) {
  const me = await needResearcher(repo, principal);
  // Groups with a second lead pass to them; the rest have nobody to take them on, so
  // they have to be dealt with first. Worked out before anything is written.
  const { handovers, stuck } = await succession(repo, me.id);
  if (stuck.length)
    throw new HttpError(
      409,
      `Name a second lead for ${stuck.map((g) => `"${g.name}"`).join(", ")} so the group passes to them, or delete it first. ` +
        "Other people are members, so a group can't be left without anyone able to run it.",
    );
  for (const { group, heirId } of handovers) await repo.upsert("groups", handOver(group, heirId, me.id));
  for (const s of await repo.where("studies", "researcherId", me.id)) {
    for (const a of await repo.where("applications", "studyId", s.id)) await repo.remove("applications", a.id, a.studyId);
    await repo.remove("studies", s.id);
  }
  for (const g of await repo.all("groups")) {
    if ((g.members || []).some((m) => m.researcherId === me.id)) await repo.upsert("groups", { ...g, members: g.members.filter((m) => m.researcherId !== me.id) });
  }
  // What this profile said about other people goes with it. An endorsement left behind
  // would keep scoring points on the leaderboard for a researcher nobody can trace back
  // to an account — and deleting and re-registering would let one person endorse the
  // same researcher again and again. Supervision entries would likewise name a profile
  // that no longer exists.
  for (const other of await repo.all("researchers")) {
    if (other.id === me.id) continue;
    const patch = {};
    const years = Object.entries(other.endorsements || {}).filter(([, v]) => v && me.id in v);
    if (years.length) {
      patch.endorsements = { ...other.endorsements };
      for (const [year, v] of years) {
        const left = { ...v };
        delete left[me.id];
        patch.endorsements[year] = left;
      }
    }
    if ((other.supervising || []).some((s) => s.researcherId === me.id)) {
      patch.supervising = other.supervising.filter((s) => s.researcherId !== me.id);
    }
    if (Object.keys(patch).length) await repo.upsert("researchers", { ...other, ...patch });
  }
  // The photo lives in its own container, so deleting the profile has to take it too.
  await repo.remove("photos", me.id, me.id);
  await repo.remove("researchers", me.id);
  // Deleting the profile ends the session, so the roadmap votes go with it rather than
  // sitting against an account the person has walked away from. The login goes too,
  // which is what makes "you can register again" true.
  await forgetVotes(repo, principal);
  await forgetAccount(repo, principal);
  return ok({ deleted: true });
}

/* ---------- withdrawal and ratings ---------- */
// A participant can withdraw up to the end of the day before the study's closing date.
async function withdrawApplication({ repo, principal, params, bill, now = Date.now() }) {
  needUser(principal);
  const [a] = await repo.where("applications", "id", params.id);
  if (!a || a.userId !== principal.userId) throw new HttpError(404, "That application doesn't exist.");
  if (a.status === "withdrawn") throw new HttpError(409, "You've already withdrawn from this study.");
  const s = await repo.get("studies", a.studyId);
  if (!s?.closesAt || today(now) >= s.closesAt) throw new HttpError(410, "Withdrawal closes the day before this study's deadline, so it's too late to withdraw.");
  const withdrawnAt = today(now);
  await repo.upsert("applications", { ...a, status: "withdrawn", withdrawnAt });
  // Withdrawing is recorded first and never fails on a payment problem: somebody's
  // right to leave a study cannot wait on Stripe being reachable.
  const refunded = await returnPlace({ repo, bill, application: a, now });
  return ok({ id: a.id, status: "withdrawn", withdrawnAt, refunded });
}

/**
 * Give a place and its money back when somebody leaves part-way through.
 *
 * The policy, which is a choice and can be reversed: a reward becomes the participant's
 * at completion and not before, so leaving before then means the researcher is refunded
 * and the place goes back on the study to be recruited again. Leaving after completion
 * takes nothing back — the money is already theirs.
 *
 * Nothing happens at the earlier stages, because no money has been taken yet: a place
 * is charged for when the experiment starts.
 *
 * The ledger already had a word for this — `returned`, "the place was given up before
 * the experiment, so nothing is owed" — which nothing ever wrote. So a study whose
 * participant walked out stayed charged for them and a place short for good.
 *
 * The refund comes first and the entry second. An entry written against a refund that
 * did not happen is worse than no entry: the books would say the researcher has their
 * money back when Stripe still has it, and `returned` is also what frees the place, so
 * the study would start recruiting against money it no longer holds.
 */
async function returnPlace({ repo, bill, application, now = Date.now() }) {
  const book = await repo.where("ledger", "studyId", application.studyId);
  const mine = (kind) => book.find((e) => e.kind === kind && e.applicationId === application.id);
  const held = mine("held");
  // Nothing taken, already earned, or already given back.
  if (!held || mine("released") || mine("returned")) return false;

  const pennies = (Number(held.reward) || 0) + (Number(held.fee) || 0);
  if (bill && held.paymentId) {
    try {
      const back = await bill.refundPlace({
        paymentIntentId: held.paymentId,
        pence: pennies,
        ref: `${application.studyId}:${application.id}`,
      });
      await addEntry(repo, {
        kind: "returned", studyId: application.studyId, applicationId: application.id,
        reward: held.reward, fee: held.fee, at: new Date(now).toISOString(),
        paymentId: back.id || "",
        note: "Withdrew before completing: the place and its money go back.",
      });
    } catch {
      // Left charged and the place left taken, which is the honest state: the money is
      // still at Stripe. Withdrawal itself has already gone through.
      return false;
    }
  } else {
    // No payment to reverse — a study running without billing configured. The place
    // still goes back, because it was never really paid for.
    await addEntry(repo, {
      kind: "returned", studyId: application.studyId, applicationId: application.id,
      reward: held.reward, fee: held.fee, at: new Date(now).toISOString(),
      note: "Withdrew before completing: the place goes back.",
    });
  }

  // And the place itself, so somebody else can take it.
  const claim = (await repo.where("claims", "studyId", application.studyId))
    .find((c) => c.applicationId === application.id);
  if (claim) await repo.remove("claims", claim.id, application.studyId);
  return true;
}

// Researchers rate each participant once their study has closed. The rating and comment are private to the researcher.
async function rateApplication({ repo, principal, params, body, now = Date.now() }) {
  const me = await needResearcher(repo, principal);
  const [a] = await repo.where("applications", "id", params.id);
  if (!a) throw new HttpError(404, "That application doesn't exist.");
  const s = await repo.get("studies", a.studyId);
  if (!s || s.researcherId !== me.id) throw new HttpError(403, "Only the researcher running this study can rate its participants.");
  if (isOpen(s, now)) throw bad("You can rate participants once the study has closed.");
  if (a.status === "withdrawn") throw bad("Participants who withdrew can't be rated.");
  const b = body || {};
  const rating = {
    stars: V.int(b.stars, "Rating", { min: 1, max: 5, required: true }),
    attended: b.attended === true ? true : b.attended === false ? false : null,
    comment: V.str(b.comment, "Comment", { max: 1000 }),
    researcherId: me.id,
    ratedAt: today(now),
  };
  await repo.upsert("applications", { ...a, rating });
  return ok({ stars: rating.stars, attended: rating.attended, comment: rating.comment, ratedAt: rating.ratedAt });
}

// Starts an ID check for the signed-in researcher or participant and returns the link to Stripe's hosted page.
// Without Stripe configured, only the local preview skips the check; a live site refuses.
/* ---------- study stages ---------- */
// Participants move through these stages. A researcher approves them on, or rejects them at eligibility and they are withdrawn.
const STAGE_EXPERIMENT = 2; // starting it is the point of no return
const STAGE_DONE = 4;
const STAGES = ["Applied", "Eligibility confirmed", "Experiment", "Validation", "Completed"];
async function ownApplication(repo, principal, id) {
  const me = await needResearcher(repo, principal);
  const [a] = await repo.where("applications", "id", id);
  if (!a) throw new HttpError(404, "That application doesn't exist.");
  const s = await repo.get("studies", a.studyId);
  if (!s || s.researcherId !== me.id) throw new HttpError(403, "Only the researcher running this study can change its applicants.");
  return a;
}
// Approve: move the participant to the next stage.
/**
 * Take one of a study's numbered places for an application, or report that none is left.
 *
 * Returns the claim, or null when the study is full. The place a given application
 * holds is looked up first so a retry keeps the one it has rather than taking another.
 *
 * Indices are tried from the number already taken upward: under a race the first few
 * attempts lose to whoever got there first, and the loop moves on. It is bounded by the
 * number of places, so a full study ends the loop rather than spinning.
 */
async function claimPlace(repo, application, money) {
  const existing = (await repo.where("claims", "studyId", application.studyId))
    .find((c) => c.applicationId === application.id);
  if (existing) return existing;

  const places = Number(money?.plan?.places) || 0;
  const taken = Math.max(0, places - (Number(money?.placesLeft) || 0));
  for (let n = taken; n < places; n++) {
    const claim = {
      id: `place:${application.studyId}:${n}`,
      studyId: application.studyId,
      applicationId: application.id,
      place: n,
      at: new Date().toISOString(),
    };
    if (await repo.claim("claims", claim)) return claim;
  }
  return null;
}

async function advanceApplication({ repo, principal, params, pay, bill, now = Date.now() }) {
  const a = await ownApplication(repo, principal, params.id);
  if (a.status === "withdrawn") throw new HttpError(409, "This participant has been withdrawn, so they can't move on.");
  const stage = Number.isInteger(a.stage) ? a.stage : 0;
  if (stage >= STAGES.length - 1) throw new HttpError(409, "This participant has already completed the study.");
  const next = stage + 1;

  // Two stages cost money, and this is where the money follows the stages.
  //
  // Starting the experiment is the point of no return: from here the researcher
  // cannot reject this person, so this is where their reward is taken and set aside.
  // A place that cannot be paid for is not a place, so this is also the only point
  // where a study can run out of room.
  //
  // Completing is where the reward stops being set aside and becomes theirs.
  if (next === STAGE_EXPERIMENT || next === STAGE_DONE) {
    const study = await repo.get("studies", a.studyId);
    const book = await repo.where("ledger", "studyId", a.studyId);
    const each = pence(study?.rewardEach);
    if (next === STAGE_EXPERIMENT) {
      const money = studyMoney(book, study || {});
      if (money.placesLeft <= 0)
        throw new HttpError(
          409,
          `All ${money.plan.places} places on this study are taken. Raise the number of participants if you want to take on more.`
        );
      // Take the place itself before taking any money for it.
      //
      // The check above reads the ledger and then decides, which two requests can both
      // pass: both see one place left, both believe they have it, and a study with ten
      // places sells eleven — the eleventh researcher charged for a place their plan
      // never had. Claiming a numbered place is a create, which Cosmos refuses when the
      // id is already there, so exactly one of two simultaneous advances is told it won.
      //
      // A retry by the same application reuses the place it already holds, because
      // otherwise a card that declined and was tried again would consume two.
      const place = await claimPlace(repo, a, money);
      if (place === null)
        throw new HttpError(
          409,
          `All ${money.plan.places} places on this study are taken. Raise the number of participants if you want to take on more.`
        );

      const fee = Math.round(each * PLATFORM_FEE_RATE);
      // The card is charged before the place is written down, not after.
      //
      // This is the one ordering that cannot leave somebody out of pocket. A place is
      // taken at the moment a participant starts the experiment, which is also the
      // moment the researcher can no longer turn them away. Charge first and a decline
      // simply means the advance does not happen: the participant stays at eligibility
      // confirmed, having done no work, and nobody is owed anything. Write the place
      // first and a decline leaves a person who has started a study that cannot pay
      // them, which is not a position to put anyone in.
      let charge;
      try {
        charge = await chargeForPlace({ repo, bill, study, application: a, pence: each + fee });
      } catch (e) {
        // A declined card must not leave the place held. Without this, every failed
        // attempt would quietly shrink the study.
        await repo.remove("claims", place.id, a.studyId);
        throw e;
      }
      await addEntry(repo, {
        kind: "held", studyId: a.studyId, applicationId: a.id,
        reward: each, fee, at: new Date(now).toISOString(),
        paymentId: charge.id || "",
        chargeId: charge.charge || "",
        note: "Place taken: the experiment has started.",
      });
    } else {
      await addEntry(repo, {
        kind: "released", studyId: a.studyId, applicationId: a.id,
        reward: each, at: new Date(now).toISOString(),
        note: "The study is complete and the reward is earned.",
      });
    }
  }

  const doc = { ...a, stage: next, stageDates: { ...(a.stageDates || {}), [next]: today(now) } };
  await repo.upsert("applications", doc);

  // Earned, so send it. If their bank details are not set up yet this does nothing
  // and the money stays owed to them — it is theirs either way, and the researcher's
  // action must not fail over somebody else's paperwork.
  let payment = null;
  // Finishing the study releases the money to the participant, but does not send it.
  // It sits as their balance until they ask for it — which is how people expect to be
  // paid for small amounts: let it build up, take it when it is worth taking, rather
  // than a separate bank transfer for every £20.
  void payEarned;

  return ok({ id: a.id, stage: next, stageDates: doc.stageDates, ...(payment ? { payment } : {}) });
}

/** One line in the book. Entries are only ever added, never changed or removed. */
/**
 * Write one line in a study's books.
 *
 * The id is the study, the application and the kind — and deliberately not the time.
 * Each application is held once, released once, returned once and paid once, so that
 * triple already names the line uniquely, and writing it twice overwrites rather than
 * adds. That matters because the second write is not hypothetical: a double-clicked
 * button, a retried function call or a client resending after a timeout all arrive as
 * the same instruction twice. With the time in the id they became two lines, and since
 * the places count is a set of application ids it still read as one place — so the
 * study looked right while the researcher was charged twice.
 */
/**
 * Take the money for one place, or say clearly why it could not be taken.
 *
 * With no billing configured this does nothing and says so, which is how the site
 * runs before a Stripe key exists and how every test that is not about money runs.
 * With billing configured a researcher without a working card cannot take a place,
 * because the alternative is recruiting people the platform has no way to pay.
 */
/* ---------- the researcher's card ---------- */

/**
 * Turn a failure from Stripe into something the person can read.
 *
 * Anything that isn't an HttpError leaves this API as "Something went wrong on our
 * side", which is true but useless: it tells neither the researcher what to do nor us
 * what broke. Stripe says precisely what it objected to, and that sentence is far more
 * use than ours — so it is passed through, with the step that failed named around it.
 */
function fromStripe(e, doing) {
  if (e instanceof HttpError) return e;
  const said = e && e.message ? e.message : "no reason given";
  // 402 and 400 are the person's to fix; anything else is Stripe's or ours.
  const status = e && e.status === 402 ? 402 : e && e.status >= 400 && e.status < 500 ? 400 : 502;
  return new HttpError(status, `${doing}: ${said}`);
}
/**
 * What the researcher's billing looks like to them: whether a card is saved, what
 * it is, and what a place will cost when one is taken.
 */
async function billingState({ repo, principal, bill }) {
  const me = await needResearcher(repo, principal);
  if (!bill)
    return ok({
      billing: false,
      saved: false,
      feePercent: FEE_PERCENT,
      why: "Card payments aren't switched on for this site yet. Nothing is charged, and you can still post studies and recruit.",
    });
  let card = { saved: false };
  if (me.stripeCustomerId) {
    try {
      card = await bill.cardState({ customerId: me.stripeCustomerId });
    } catch {
      // Stripe being unreachable is not the same as having no card, and must not
      // read as "you never added one".
      card = { saved: !!me.cardPaymentMethodId, brand: me.cardBrand || "card", last4: me.cardLast4 || "", unknown: true };
    }
  }
  return ok({
    billing: true,
    stub: !!bill.stub,
    feePercent: FEE_PERCENT,
    // Safe to hand out: this is the key the browser uses to send a card straight to
    // Stripe, and it cannot move money or read anything on its own.
    publishableKey: process.env.STRIPE_PUBLISHABLE_KEY || "",
    ...card,
  });
}

/**
 * Start saving a card. Stripe's own form does the collecting, so what comes back is
 * a client secret and nothing that could identify a card.
 */
async function billingSetup({ repo, principal, bill }) {
  const me = await needResearcher(repo, principal);
  if (!bill)
    throw new HttpError(503, "Card payments aren't switched on for this site yet, so there's nothing to add a card to. Nothing is being charged in the meantime.");
  if (!bill.stub && !process.env.STRIPE_PUBLISHABLE_KEY)
    throw new HttpError(503, "Card payments are half set up: the secret key is in place but STRIPE_PUBLISHABLE_KEY is missing, and the browser needs it to send a card to Stripe.");
  let customerId = me.stripeCustomerId;
  try {
    if (!customerId) {
      const payer = await bill.createPayer({ email: me.email, name: me.name, userId: principal.userId });
      customerId = payer.id;
      await repo.upsert("researchers", { ...me, stripeCustomerId: customerId });
    }
  } catch (e) {
    throw fromStripe(e, "Stripe wouldn't set up a billing account");
  }
  let intent;
  try {
    intent = await bill.startCard({ customerId });
  } catch (e) {
    throw fromStripe(e, "Stripe wouldn't start the card form");
  }
  // The stand-in saves the card as soon as setup starts, so the local flow can be
  // walked end to end without a browser.
  if (bill.stub) await billingConfirm({ repo, principal, bill });
  return ok({ clientSecret: intent.clientSecret, stub: !!bill.stub });
}

/**
 * Called once the browser has confirmed the card with Stripe. The id and the last
 * four digits are copied onto the profile so a place can be charged later without
 * asking Stripe who the card is every time.
 */
async function billingConfirm({ repo, principal, bill }) {
  const me = await needResearcher(repo, principal);
  if (!bill || !me.stripeCustomerId) throw new HttpError(409, "There's no card being set up.");
  let card;
  try {
    card = await bill.cardState({ customerId: me.stripeCustomerId });
  } catch (e) {
    throw fromStripe(e, "Stripe wouldn't confirm the card");
  }
  if (!card.saved) throw new HttpError(409, "That card wasn't saved. Try adding it again.");
  await repo.upsert("researchers", {
    ...me,
    cardPaymentMethodId: card.paymentMethodId,
    cardBrand: card.brand || "card",
    cardLast4: card.last4 || "",
    cardExpires: card.expires || "",
  });
  return ok({ saved: true, brand: card.brand, last4: card.last4, expires: card.expires });
}

/** Take the card off the account. Studies already running still owe what they owe. */
async function billingForget({ repo, principal, bill }) {
  const me = await needResearcher(repo, principal);
  if (bill && me.cardPaymentMethodId) {
    try {
      await bill.forgetCard({ customerId: me.stripeCustomerId, paymentMethodId: me.cardPaymentMethodId });
    } catch {
      // Already gone at Stripe's end is the outcome we wanted anyway.
    }
  }
  await repo.upsert("researchers", { ...me, cardPaymentMethodId: "", cardBrand: "", cardLast4: "", cardExpires: "" });
  return ok({ saved: false });
}

async function chargeForPlace({ repo, bill, study, application, pence }) {
  // No payments configured on this deployment means no experiment can start.
  //
  // This used to return quietly and let the place be taken for nothing. That was how
  // the site worked before billing existed, and it leaves a trail behind it: the place
  // is held, the study completes, the reward is marked earned, and a participant is
  // owed money that was never collected from anybody. Found exactly that way — a £20
  // reward sitting withdrawable with no charge behind it anywhere in Stripe.
  //
  // Refusing here is the last moment it can be refused for free: nobody has started
  // the experiment yet, so nobody is out of pocket. A researcher cannot fix this
  // themselves, so the message does not ask them to; whoever runs the site has to set
  // the Stripe keys, and /api/health reports whether they are there.
  if (!bill)
    throw new HttpError(
      402,
      "This site can't take payments at the moment, so experiments can't be started. Nobody has been charged and nothing has been lost — please get in touch, and we'll sort it out."
    );
  const owner = study && (await repo.get("researchers", study.researcherId));
  if (!owner || !owner.stripeCustomerId || !owner.cardPaymentMethodId)
    throw new HttpError(402, "Add a payment card before taking on participants. Your card is charged for each place as it is taken, never before.");
  // Not while a chargeback is open on this account.
  //
  // A dispute means money already charged is being pulled back. Carrying on taking new
  // places would extend more credit in the middle of an argument about the last lot,
  // and every one of those places is a promise to pay a participant. Stopping here is
  // the one point where that can be refused without anyone having started work.
  if ((owner.disputes || []).some((d) => d.open))
    throw new HttpError(
      402,
      "There's an open card dispute on your account, so new places can't be taken until it's resolved. Get in touch and we'll sort it out."
    );
  try {
    return await bill.chargePlace({
      customerId: owner.stripeCustomerId,
      paymentMethodId: owner.cardPaymentMethodId,
      pence,
      ref: application.id,
      researcherId: study.researcherId,
      studyId: study.id,
      note: `HumAIn Labs — one place on ${study.title || "your study"}`,
    });
  } catch (e) {
    // Stripe's own words are more use than ours, and the researcher is the one who
    // can act on them. The place is not recorded, so this is safe to retry.
    const why = e.declineCode === "insufficient_funds" ? "Your card was declined for insufficient funds." : e.message || "Your card was declined.";
    throw new HttpError(402, `${why} The place hasn't been taken, so you can update your card and try again.`);
  }
}

async function addEntry(repo, fields) {
  const row = entry(fields);
  await repo.upsert("ledger", { ...row, id: `led:${row.studyId}:${row.applicationId}:${row.kind}` });
  return row;
}
// Reject at eligibility: the participant is withdrawn and does not proceed.
async function rejectApplication({ repo, principal, params, now = Date.now() }) {
  const a = await ownApplication(repo, principal, params.id);
  if (a.status === "withdrawn") throw new HttpError(409, "This participant has already been withdrawn.");
  if ((Number.isInteger(a.stage) ? a.stage : 0) > 1) throw new HttpError(409, "Eligibility can only be rejected before the experiment starts.");
  const withdrawnAt = today(now);
  await repo.upsert("applications", { ...a, status: "withdrawn", withdrawnAt, withdrawReason: "eligibility" });
  return ok({ id: a.id, status: "withdrawn", withdrawnAt, withdrawReason: "eligibility" });
}

/* ---------- uptime ---------- */
// The service writes down its own checks so the status page can show more than "right now".
// One successful record proves three things at once: the site served a page, the API answered it,
// and the database took the write. A total outage leaves a gap instead of a red mark, because
// nothing is running to write one; the page shows those gaps grey rather than counting them as up.
const UPTIME_DAYS = 90;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
let lastRecorded = 0;

async function recordCheck(repo, now) {
  // Once a minute is plenty for a status page and keeps ordinary page loads cheap.
  if (now - lastRecorded < 60000) return;
  lastRecorded = now;
  const id = dayKey(now);
  const existing = await repo.get("uptime", id);
  const doc = existing || { id, day: id, checks: 0, fails: 0, firstAt: new Date(now).toISOString() };
  doc.checks = (doc.checks || 0) + 1;
  doc.lastAt = new Date(now).toISOString();
  await repo.upsert("uptime", doc);
}

/**
 * The monthly baseline the leaderboard measures movement against.
 *
 * On the first request of a calendar month, every researcher's points for the year are
 * written down. The board itself stays live — it always shows where people stand now —
 * and the arrows say how that compares with the start of the month. Points are stored
 * rather than ranks, so movement is still right when the board is filtered to one
 * discipline: the client ranks the same subset on both sides of the comparison.
 */
const monthKey = (t) => new Date(t).toISOString().slice(0, 7);
const prevMonthKey = (t) => {
  const d = new Date(t);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
};

async function monthlyBaseline(repo, researchers, now) {
  const year = new Date(now).getFullYear();
  const id = `${monthKey(now)}-${year}`;
  try {
    if (!(await repo.get("standings", id))) {
      await repo.upsert("standings", {
        id,
        month: monthKey(now),
        year,
        at: new Date(now).toISOString(),
        points: Object.fromEntries(researchers.map((r) => [r.id, scoreFor(r, year).points])),
      });
    }
    const last = await repo.get("standings", `${prevMonthKey(now)}-${year}`);
    return last ? { since: last.month, points: last.points || {} } : null;
  } catch (e) {
    // No baseline is a reason to show no arrows, never a reason to fail the page.
    return null;
  }
}

async function statusData({ repo, now = Date.now() }) {
  let recorded = true;
  try {
    await recordCheck(repo, now);
  } catch (e) {
    // The database is unreachable or the container isn't there yet. Say so rather than guess.
    recorded = false;
  }
  let rows = [];
  try {
    rows = await repo.all("uptime");
  } catch (e) {
    recorded = false;
  }
  const cutoff = dayKey(now - (UPTIME_DAYS - 1) * 86400000);
  const kept = rows.filter((r) => r.day >= cutoff).sort((a, b) => String(a.day).localeCompare(String(b.day)));
  const since = rows.length ? rows.map((r) => r.day).sort()[0] : null;
  return ok({
    days: kept.map((r) => ({ day: r.day, checks: r.checks || 0, fails: r.fails || 0 })),
    window: UPTIME_DAYS,
    recordingSince: since,
    database: recorded,
    now: new Date(now).toISOString(),
  });
}

/* ---------- roadmap votes ---------- */
// Signed-in people say which planned work they want first. A vote belongs to the account that
// cast it, so it counts once and can be changed later. Anyone can read the counts; only a
// signed-in person can add to them, which keeps the numbers worth reading.
const VOTE_IDS = ["payments", "sessions", "messaging"];
const voterKey = (principal) => (principal ? "u:" + principal.userId : null);
const tally = (doc, voter) => ({
  id: doc.id,
  up: Object.values(doc.voters || {}).filter((v) => v === "up").length,
  down: Object.values(doc.voters || {}).filter((v) => v === "down").length,
  mine: voter ? (doc.voters || {})[voter] || null : null,
});

async function roadmap({ repo, principal }) {
  const voter = voterKey(principal);
  let rows = [];
  try {
    rows = await repo.all("votes");
  } catch (e) {
    // No votes container yet, or the database is unreachable. The page hides the buttons.
    return ok({ items: [], available: false });
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ok({ items: VOTE_IDS.map((id) => tally(byId.get(id) || { id }, voter)), available: true });
}

async function roadmapVote({ repo, principal, params, body }) {
  const id = V.oneOf(params.id, "Item", VOTE_IDS);
  if (!id) throw bad("That isn't something you can vote on.");
  const choice = V.oneOf(body && body.vote, "Vote", ["up", "down"], null);
  const voter = voterKey(principal);
  if (!voter) throw new HttpError(401, "Sign in to vote on what gets built next.");
  const existing = await repo.get("votes", id);
  const doc = existing || { id, voters: {} };
  doc.voters = { ...(doc.voters || {}) };
  // Choosing the same arrow again takes the vote back.
  if (!choice || doc.voters[voter] === choice) delete doc.voters[voter];
  else doc.voters[voter] = choice;
  await repo.upsert("votes", doc);
  return ok(tally(doc, voter));
}

/**
 * Peer endorsement: one researcher vouching for another's work in a given year.
 *
 * Deliberately narrow, because this feeds a public ranking:
 *   - only a verified researcher may endorse, so an endorsement costs an institution-checked account
 *   - one endorsement per pair per year, and endorsing again takes it back
 *   - nobody can endorse themselves
 *   - only the current year and the one before it, so standings for closed years stay put
 * Who endorsed whom is kept on the record but never sent out; only counts are.
 */
async function endorseResearcher({ repo, principal, params, body, now = Date.now() }) {
  const me = await needResearcher(repo, principal);
  if (!me.verified) throw new HttpError(403, "Verify your institution email before endorsing another researcher.");
  const target = await repo.get("researchers", String(params.id || ""));
  if (!target) throw new HttpError(404, "That researcher isn't listed any more.");
  if (target.id === me.id) throw bad("You can't endorse yourself.");
  const thisYear = new Date(now).getFullYear();
  const year = V.int(body && body.year, "Year", { min: thisYear - 1, max: thisYear, required: true });

  const endorsements = { ...(target.endorsements || {}) };
  const forYear = { ...(endorsements[String(year)] || {}) };
  if (forYear[me.id]) delete forYear[me.id];
  else forYear[me.id] = today(now);
  endorsements[String(year)] = forYear;
  const doc = { ...target, endorsements };
  await repo.upsert("researchers", doc);
  return ok(researcherFor(doc, me.id));
}

async function idStart({ repo, principal, body, idcheck = startStripeCheck, env = process.env }) {
  needUser(principal);
  const researcher = await myResearcher(repo, principal);
  const record = researcher || (await myParticipant(repo, principal));
  if (!record) throw new HttpError(412, "Set up your profile first.");
  if (record.idVerified) return ok({ verified: true });
  const coll = researcher ? "researchers" : "participants";
  if (!env.STRIPE_SECRET_KEY) {
    if (env.DEV_SHOW_CODES !== "1") throw new HttpError(503, "Identity checks aren't set up yet. Try again later.");
    await repo.upsert(coll, { ...record, idVerified: { at: today(), preview: true } });
    return ok({ verified: true, preview: true });
  }
  const returnUrl = env.SITE_URL && body?.returnUrl && String(body.returnUrl).startsWith(env.SITE_URL) ? body.returnUrl : env.SITE_URL || undefined;
  const session = await idcheck({ key: env.STRIPE_SECRET_KEY, userId: principal.userId, role: researcher ? "researcher" : "participant", returnUrl });
  await repo.upsert(coll, { ...record, idCheck: { sessionId: session.id, status: "pending", startedAt: today() } });
  return ok({ verified: false, url: session.url });
}

// Applies a verified (or failed) result from Stripe's webhook to the person it was started for.
/**
 * Money and account events from Stripe, as they happen.
 *
 * Without this the site only ever learns what it thinks to go and ask. Three things
 * it would never ask about:
 *
 * A dispute. A researcher's card charge being charged back is money leaving the
 * platform with no sign of it here, and the account that did it can carry on taking
 * places. Recording it and stopping further charges while it is open is the whole
 * protection — not a punishment, just not extending more credit mid-argument.
 *
 * A refund made outside this site, in Stripe's dashboard. The books would disagree
 * with Stripe silently, which is the worst way for books to be wrong.
 *
 * A participant finishing payout onboarding. Polling finds it eventually, on their
 * next visit; this makes the Withdraw button work the moment Stripe says it can.
 *
 * Every branch is idempotent, because Stripe retries and will send the same event
 * again. Unknown events are ignored rather than treated as errors: Stripe sends more
 * than any endpoint subscribes to, and a 500 makes it retry forever.
 */
async function stripeEvent({ repo, event, now = Date.now() }) {
  const type = String(event?.type || "");
  const obj = event?.data?.object || {};
  const at = new Date(now).toISOString();

  // --- a card charge disputed or the dispute resolved
  if (type === "charge.dispute.created" || type === "charge.dispute.closed") {
    const meta = obj.metadata || {};
    const researcherId = meta.researcherId || "";
    if (!researcherId) return { handled: type, matched: false };
    const r = await repo.get("researchers", researcherId);
    if (!r) return { handled: type, matched: false };
    const open = type === "charge.dispute.created" && obj.status !== "won";
    const disputes = (r.disputes || []).filter((d) => d.id !== obj.id);
    disputes.push({
      id: String(obj.id || ""),
      charge: String(obj.charge || ""),
      studyId: String(meta.studyId || ""),
      applicationId: String(meta.applicationId || ""),
      pence: Math.round(Number(obj.amount) || 0),
      reason: String(obj.reason || ""),
      status: String(obj.status || ""),
      open,
      at,
    });
    await repo.upsert("researchers", { ...r, disputes });
    return { handled: type, matched: true, open };
  }

  // --- money given back at Stripe rather than here
  if (type === "charge.refunded") {
    const meta = obj.metadata || {};
    const studyId = meta.studyId || "";
    const applicationId = meta.applicationId || "";
    if (!studyId || !applicationId) return { handled: type, matched: false };
    const book = await repo.where("ledger", "studyId", studyId);
    const mine = (kind) => book.find((e) => e.kind === kind && e.applicationId === applicationId);
    const held = mine("held");
    // Already recorded here, by a withdrawal that did the refund itself. Nothing to do,
    // which is what makes a retry of this event harmless.
    if (!held || mine("returned")) return { handled: type, matched: false };
    await addEntry(repo, {
      kind: "returned", studyId, applicationId,
      reward: held.reward, fee: held.fee, at,
      paymentId: String(obj.id || ""),
      note: "Refunded at Stripe, so the place and its money go back.",
    });
    const claim = (await repo.where("claims", "studyId", studyId)).find((c) => c.applicationId === applicationId);
    if (claim) await repo.remove("claims", claim.id, studyId);
    return { handled: type, matched: true };
  }

  // --- a participant's payout account changed
  // v1 sends account.updated; Accounts v2 sends its own event with the account under
  // `data.object`. Both carry the userId this platform put in metadata at creation,
  // which is the only link back to a person here.
  if (type === "account.updated" || type.startsWith("v2.core.account")) {
    const userId = (obj.metadata || {}).userId || "";
    if (!userId) return { handled: type, matched: false };
    const [p] = await repo.where("participants", "userId", userId);
    if (!p) return { handled: type, matched: false };
    const ready = payoutsReadyFrom(obj);
    if (p.payoutsReady === ready) return { handled: type, matched: true, ready };
    await repo.upsert("participants", { ...p, payoutsReady: ready, payoutsCheckedAt: at });
    return { handled: type, matched: true, ready };
  }

  return { handled: null };
}

/**
 * Whether an account in an event can actually be sent money.
 *
 * Read from whichever shape arrived: v1 puts it in `capabilities.transfers`, v2 under
 * the recipient configuration. Anything else reads as not ready, because the cost of
 * guessing wrong the other way is a Withdraw button that fails at Stripe.
 */
function payoutsReadyFrom(account) {
  const v1 = account?.capabilities?.transfers;
  if (v1) return v1 === "active";
  const v2 = account?.configuration?.recipient?.capabilities?.stripe_balance;
  const transfers = v2?.stripe_transfers?.status || v2?.payouts?.status;
  return transfers === "active";
}

async function identityEvent({ repo, event }) {
  const s = event?.data?.object || {};
  const userId = s.metadata?.userId;
  const role = s.metadata?.role;
  if (!userId || !String(event?.type || "").startsWith("identity.verification_session.")) return;
  const researcher = role === "researcher" ? (await repo.where("researchers", "userId", userId))[0] : null;
  const coll = researcher ? "researchers" : "participants";
  const record = researcher || (await repo.get("participants", participantId(userId)));
  if (!record) return;
  if (event.type === "identity.verification_session.verified") {
    await repo.upsert(coll, { ...record, idVerified: { at: today(), sessionId: s.id }, idCheck: { sessionId: s.id, status: "verified" } });
  } else {
    await repo.upsert(coll, { ...record, idCheck: { sessionId: s.id, status: event.type.replace("identity.verification_session.", "") } });
  }
}

/* ================= paying participants =================
 * A participant is paid through a connected account of their own. Stripe collects
 * their bank details and verifies them; none of it passes through here.
 *
 * Nothing in this section decides what anybody is owed — the ledger did that when
 * the study was completed. These handlers only move what is already earned.
 */

// "Try again shortly" was the wrong thing to say: waiting never fixes a missing key,
// and it sent people back to press the button again for nothing. Say what is actually
// true — the site cannot pay out yet — and make clear nothing they earn is lost.
const PAYOUTS_OFF =
  "Payouts aren't switched on for this site yet, so there's nothing to set up at the moment. Anything you earn is recorded and will be waiting when they are.";

async function mustBeParticipant(repo, principal) {
  const me = await myParticipant(repo, principal);
  if (!me) throw new HttpError(403, "Set up your participant details before arranging payouts.");
  return me;
}

/** What one person has earned and not yet been sent, in pence. */
async function owedTo(repo, userId) {
  const mine = await repo.where("applications", "userId", userId);
  let owed = 0;
  for (const a of mine) {
    const book = await repo.where("ledger", "studyId", a.studyId);
    for (const e of book) {
      if (e.applicationId !== a.id) continue;
      if (e.kind === "released") owed += e.reward;
      else if (e.kind === "paid") owed -= e.reward;
    }
  }
  return owed;
}

/** Where a participant's payout account has got to, and what they are owed. */
/**
 * Start payout setup over.
 *
 * Someone can end up with an account that cannot be finished — opened under settings
 * since changed, abandoned halfway, or made in the wrong name — and with no way out
 * of it the Withdraw button fails forever and the only remedy is asking us. This
 * forgets the account so the next setup opens a fresh one.
 *
 * It touches nothing but the link to Stripe. What they have earned lives in the
 * ledger, which this does not go near, so the balance survives the reset and is still
 * there to withdraw once the new account works.
 */
async function payoutReset({ repo, principal }) {
  const me = await mustBeParticipant(repo, principal);
  if (!me.stripeAccountId) throw new HttpError(409, "There's no payout setup to start over.");
  // The attempt number rises so the next account gets an idempotency key Stripe has
  // not seen; without it Stripe would hand back the very account being abandoned.
  await repo.upsert("participants", {
    ...me,
    stripeAccountId: "",
    payoutsReady: false,
    payoutAttempt: (Number(me.payoutAttempt) || 0) + 1,
  });
  return ok({ reset: true, owed: pounds(await owedTo(repo, principal.userId)) });
}

async function payoutState({ repo, principal, pay }) {
  const me = await mustBeParticipant(repo, principal);
  // The ledger is kept by study, so what one person is owed is gathered from their
  // own applications rather than queried across every study on the site.
  const owed = await owedTo(repo, principal.userId);

  let account = { ready: false, submitted: false, needs: [] };
  if (me.stripeAccountId && pay) {
    try {
      account = await pay.accountState({ accountId: me.stripeAccountId });
    } catch {
      // Stripe being unreachable is not the same as having no account, and it must
      // not read as "you never set this up".
      account = { ready: !!me.payoutsReady, submitted: true, needs: [], unknown: true };
    }
  }
  return ok({
    hasAccount: !!me.stripeAccountId,
    ready: !!account.ready,
    submitted: !!account.submitted,
    needs: account.needs || [],
    owed: pounds(owed),
    available: !!pay,
    // For the form on the page: the key its bank fields are tokenised with, and the
    // name and country already on their record so neither is asked for twice.
    publishableKey: process.env.STRIPE_PUBLISHABLE_KEY || "",
    name: me.name || "",
    country: countryCode(me.country),
  });
}

/**
 * Take a participant's payout details from this site's own form.
 *
 * This is the whole point of the accounts being created with no Stripe dashboard: the
 * requirements collector is this platform, so the questions can be asked here and
 * submitted, instead of sending somebody to a Stripe page part way through withdrawing
 * their £20.
 *
 * What arrives: an address, a date of birth, their agreement to Stripe's recipient
 * terms, and a token standing for their bank account. The sort code and account number
 * are never in this request — the browser sends those to Stripe and passes on the
 * token, exactly as the researcher's card does.
 *
 * The name is taken from the participant's own record rather than asked twice.
 */
async function payoutDetails({ repo, principal, body, pay, ip, userAgent, now = Date.now() }) {
  const me = await mustBeParticipant(repo, principal);
  if (!pay) throw new HttpError(503, PAYOUTS_OFF);
  if (!me.stripeAccountId) throw new HttpError(409, "Start setting up payouts first.");
  if (typeof pay.submitDetails !== "function") throw new HttpError(503, PAYOUTS_OFF);

  const b = body || {};
  const line1 = V.str(b.line1, "Address", { required: true, max: 200 });
  const city = V.str(b.city, "Town or city", { required: true, max: 120 });
  const postalCode = V.str(b.postcode, "Postcode", { required: true, max: 20 });
  const line2 = V.str(b.line2, "Address line 2", { max: 200 });

  const year = new Date(now).getUTCFullYear();
  const day = V.int(b.day, "Day of birth", { min: 1, max: 31, required: true });
  const month = V.int(b.month, "Month of birth", { min: 1, max: 12, required: true });
  // Being 18 is the rule that means something here, and it is checked against.
  //
  // The lower bound is only there to catch a typo, so it is a flat 1900 rather than a
  // sliding 120 years. A sliding floor landed on 1906 and quietly rejected Stripe's own
  // test dates of birth — 1901-01-01 and 1902-01-01, the only values that verify in a
  // sandbox — which made the whole flow impossible to try end to end. A floor that
  // blocks testing costs more than it catches.
  // The floor is a fixed 1900, not a sliding 120 years. Stripe's own limit is 13 to 120
  // years old, and the dates of birth that verify in a sandbox are 1901-01-01 and
  // 1902-01-01; a sliding floor landed on 1906 and rejected both, so a test account
  // could never be made ready. Refusing somebody for being too old is also the worse
  // failure: nobody is harmed by an odd year, and a real person turned away at the last
  // field has no way round it. Eighteen is this site's own rule and stays.
  const born = V.int(b.year, "Year of birth", { min: 1900, max: year - 18, required: true });

  // Not a checkbox we can shrug at: Stripe needs a contract with the person it pays,
  // and this is the record that one exists. Without agreement there is nothing to send.
  if (b.agreed !== true) throw bad("Tick the box to accept Stripe's terms for being paid.");

  const token = V.str(b.bankToken, "Bank details", { required: true, max: 200 });
  // A token, never a number. If an account number arrives here something has gone wrong
  // in the page and it must not be forwarded or logged.
  if (!/^(btok|ba)_/.test(token)) throw bad("Your bank details didn't reach Stripe. Try entering them again.");

  const names = splitWholeName(me.name);
  try {
    await pay.submitDetails({
      accountId: me.stripeAccountId,
      given: names.given,
      surname: names.surname,
      address: { line1, line2, city, postalCode, country: countryCode(me.country) },
      dob: { day, month, year: born },
      tos: { at: new Date(now).toISOString(), ip: clientIp(ip), userAgent: userAgent || "" },
    });
    await pay.attachBankAccount({ accountId: me.stripeAccountId, token });
  } catch (e) {
    throw fromStripe(e, "Stripe wouldn't accept those payout details");
  }

  // Read back rather than assume: Stripe decides when an account can be paid, and the
  // page should show what Stripe says, not what we hoped.
  let state = { ready: false, needs: [] };
  try {
    state = await pay.accountState({ accountId: me.stripeAccountId });
  } catch {
    // Unreachable now does not mean unsaved. The details went in; the page can ask again.
  }
  await repo.upsert("participants", { ...me, payoutsReady: !!state.ready, payoutsCheckedAt: new Date(now).toISOString() });
  return ok({ ready: !!state.ready, needs: state.needs || [] });
}

/**
 * A plain IP address, out of whatever the host put in front of us.
 *
 * Stripe refused "Invalid IP Address. Must be a valid IPv4 or IPv6 address" because
 * what arrives here is rarely a bare address: Azure appends the source port
 * ("1.2.3.4:56789"), IPv6 arrives bracketed with a port, proxies prepend a list, and
 * Node's own socket reports IPv4 as "::ffff:127.0.0.1". Any of those sent as-is fails,
 * and it fails at the end of a form somebody has just filled in.
 *
 * Returns "" when nothing valid can be read, so the caller can leave the field out
 * rather than send something Stripe will reject.
 */
function clientIp(value) {
  let v = String(value || "").split(",")[0].trim();
  if (!v) return "";
  // [2001:db8::1]:443 — bracketed IPv6, with or without a port.
  const bracketed = v.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracketed) v = bracketed[1];
  // 1.2.3.4:56789 — a port on an IPv4 address. One colon only, or it is IPv6.
  else if ((v.match(/:/g) || []).length === 1 && v.includes(".")) v = v.split(":")[0];
  // ::ffff:127.0.0.1 — how Node reports an IPv4 socket.
  const mapped = v.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mapped) v = mapped[1];

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v)) {
    return v.split(".").every((n) => Number(n) <= 255) ? v : "";
  }
  // IPv6: hex groups and colons, optionally with a trailing IPv4 part.
  if (/^[0-9a-f:]+$/i.test(v) && v.includes(":")) return v;
  if (/^[0-9a-f:]+:\d{1,3}(\.\d{1,3}){3}$/i.test(v)) return v;
  return "";
}

/** First word is the given name, the rest the surname. Stripe wants them apart. */
function splitWholeName(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  return { given: parts[0] || "", surname: parts.slice(1).join(" ") || parts[0] || "" };
}

/**
 * The key the page needs to show Stripe's onboarding form inside this site.
 *
 * Researchers get a card form on the page because money moves from them: Stripe takes
 * a card and that is the transaction. A participant is being paid, so Stripe has to
 * establish who they are before it will send money — name, address, date of birth,
 * bank details, their agreement to Stripe's terms. Those questions cannot be collected
 * on this site's own form and handed over; that is the platform taking on identity
 * checks it is not registered to do.
 *
 * What it can do is ask them here rather than somewhere else. This hands the browser a
 * single-use session so Stripe renders its own form in the page.
 *
 * A fresh session every call, never stored: they are single-use and expire in minutes.
 */
async function payoutSession({ repo, principal, pay }) {
  const me = await mustBeParticipant(repo, principal);
  if (!pay) throw new HttpError(503, PAYOUTS_OFF);
  if (!me.stripeAccountId) throw new HttpError(409, "Start setting up payouts first.");
  if (typeof pay.accountSession !== "function") return ok({ clientSecret: "", embedded: false });
  try {
    const s = await pay.accountSession({ accountId: me.stripeAccountId });
    // No secret back means this deployment cannot embed. Saying so plainly lets the
    // page offer the hosted form instead of showing an empty box.
    return ok({ clientSecret: s.clientSecret || "", embedded: !!s.clientSecret, publishableKey: process.env.STRIPE_PUBLISHABLE_KEY || "" });
  } catch (e) {
    throw fromStripe(e, "Stripe wouldn't start the payout form");
  }
}

/**
 * Start, or pick up, setting up payouts. Safe to call again: a participant who
 * half-finished gets a fresh link onto the same account rather than a second one.
 */
/** The site's own address, from a URL on it. Used to answer Stripe's web-presence
 * requirement on a participant's behalf. */
function siteOrigin(url) {
  try {
    return new URL(String(url)).origin;
  } catch {
    return "";
  }
}

async function payoutSetup({ repo, principal, body, pay }) {
  const me = await mustBeParticipant(repo, principal);
  if (!pay) throw new HttpError(503, PAYOUTS_OFF);
  const back = String((body && body.returnUrl) || "").slice(0, 500);
  if (!/^https?:\/\//.test(back)) throw bad("Where to return to is missing.");

  let id = me.stripeAccountId;
  let attempt = Number(me.payoutAttempt) || 0;

  // An account opened under earlier settings has to be abandoned, not reused.
  //
  // Accounts created before this platform said "individual" were treated by Stripe as
  // businesses, and onboarding asked those people for a company structure and a company
  // number. Reusing the stored id means a new link onto that same old account, so the
  // person sees the same wrong questions no matter what is fixed here. Only an account
  // that has gone nowhere is discarded: once it is ready, money may have moved through
  // it, and the right thing then is to leave it alone.
  if (id) {
    try {
      const state = await pay.accountState({ accountId: id });
      if (state.entityType && state.entityType !== "individual" && !state.ready) {
        id = "";
        attempt += 1;
      }
    } catch {
      // If Stripe cannot be asked, carry on with what we have rather than opening a
      // second account on a guess.
    }
  }

  // An account that is kept still needs the platform's profile answers.
  //
  // Those answers are set when an account is created, which does nothing for anyone who
  // already had one — they go on seeing the business-website question however correct
  // the creation path becomes. Sending them as an update repairs the account in place.
  // Only while it is not ready: a live account may have had money through it. A failure
  // here is not worth blocking on, because the link below still works without it.
  if (id && typeof pay.updateProfile === "function") {
    try {
      const state = await pay.accountState({ accountId: id });
      if (!state.ready) await pay.updateProfile({ accountId: id, siteUrl: siteOrigin(back) });
    } catch {
      // Left as it is; they can still complete onboarding, business website and all.
    }
  }

  try {
    if (!id) {
      const made = await pay.createRecipient({
        email: me.email, name: me.name, country: me.country, userId: principal.userId, attempt,
        // Where they took part, taken from the page they will come back to, so this
        // needs no separate configuration and is right on every deployment.
        siteUrl: siteOrigin(back),
      });
      id = made.id;
      // Written down before they are sent anywhere: if the tab dies on the way, they
      // come back to the same account instead of starting a second one.
      await repo.upsert("participants", { ...me, stripeAccountId: id, payoutAttempt: attempt, payoutsReady: false });
    }
  } catch (e) {
    throw fromStripe(e, "Stripe wouldn't set up a payout account");
  }
  try {
    const link = await pay.onboardingLink({ accountId: id, refreshUrl: back, returnUrl: back });
    return ok({ url: link.url, stub: !!link.stub });
  } catch (e) {
    throw fromStripe(e, "Stripe wouldn't open the payout form");
  }
}

/**
 * Pay what a participant has earned on one application, if their account is ready.
 *
 * Called the moment a study is marked complete, and again by the sweep for anyone
 * who had not set up payouts at the time. Earning and being paid are separate events
 * on purpose: the reward is theirs either way, and waiting on their bank details
 * cannot quietly turn into not being paid.
 *
 * Returns what happened rather than throwing, because this runs inside the
 * researcher's own request and their action must not fail over somebody else's
 * missing bank details.
 */
async function payEarned(repo, pay, application, now = Date.now(), bill = null) {
  if (!pay) return { paid: false, why: "no-payouts" };
  const book = await repo.where("ledger", "studyId", application.studyId);
  const mine = book.filter((e) => e.applicationId === application.id);
  const owed = mine.reduce((n, e) => n + (e.kind === "released" ? e.reward : e.kind === "paid" ? -e.reward : 0), 0);
  if (owed <= 0) return { paid: false, why: "nothing-owed" };

  // The charge that paid for this place, so the transfer can name its source and go
  // through while that charge is still settling. Lines written before this was kept
  // have the payment but not the charge, so it is looked up once and written back.
  const held = mine.find((e) => e.kind === "held");
  let source = (held && held.chargeId) || "";
  if (!source && held && held.paymentId && bill && typeof bill.chargeFor === "function") {
    try {
      source = await bill.chargeFor({ paymentIntentId: held.paymentId });
      if (source) await addEntry(repo, { ...held, chargeId: source });
    } catch {
      // Without it the transfer falls back to the available balance, which is how it
      // behaved before. Not worth failing a withdrawal over.
    }
  }

  const who = await repo.get("participants", participantId(application.userId));
  if (!who || !who.stripeAccountId) return { paid: false, why: "no-account" };
  try {
    const state = await pay.accountState({ accountId: who.stripeAccountId });
    if (!state.ready) return { paid: false, why: "not-ready" };
    // The reference is the application, so a retry after a dropped reply settles
    // onto the same transfer rather than paying twice.
    const sent = await pay.sendReward({
      accountId: who.stripeAccountId,
      pence: owed,
      ref: application.id,
      // Which account this is going to, so a new one after a reset is a new request.
      attempt: Number(who.payoutAttempt) || 0,
      sourceTransaction: source,
      // Which attempt this is, so a retry after a definite failure is a new request.
      tries: Number(held && held.tries) || 0,
      note: "HumAIn Labs study reward",
    });
    await addEntry(repo, {
      kind: "paid", studyId: application.studyId, applicationId: application.id,
      reward: owed, at: new Date(now).toISOString(),
      note: sent.stub ? "Sent (local stand-in, no real money moved)." : "Reward sent to the participant.",
    });
    return { paid: true, pence: owed };
  } catch (err) {
    // A refusal Stripe answered is a refusal we can trust: the money did not move, and
    // the next attempt needs a key of its own or Stripe will replay this very answer
    // for the next day rather than trying again. A reply that never arrived is the
    // opposite — it might mean the transfer went through — so that one keeps its key
    // and collapses onto the original.
    const definite = Number(err.status) >= 400 && Number(err.status) < 500;
    if (definite && held) {
      try {
        await addEntry(repo, { ...held, tries: (Number(held.tries) || 0) + 1 });
      } catch {
        // Worth trying, not worth failing the withdrawal over: the worst case is the
        // same key again, which is where this started.
      }
    }
    // Stripe refusing is not the researcher's problem and must not undo the stage.
    return { paid: false, why: "stripe-error", error: err.message };
  }
}

/** Anything earned but not yet sent, swept up now that an account may be ready. */
async function payoutSweep({ repo, principal, pay, bill, now = Date.now() }) {
  const me = await mustBeParticipant(repo, principal);
  if (!pay) throw new HttpError(503, PAYOUTS_OFF);

  // This is the withdraw button. Money is released to a participant when a study
  // finishes and then waits here, because a separate bank transfer for every £20 is
  // not what anyone wants — they let it build and take it when it is worth taking.
  //
  // The refusals below are the difference between a button that works and one that
  // appears to do nothing: without them, asking with no balance, no payout details or
  // half-finished onboarding all returned a cheerful zero.
  if (!me.stripeAccountId) throw new HttpError(409, "Set up payouts first, so we know where to send it.");
  if ((await owedTo(repo, principal.userId)) <= 0) throw new HttpError(409, "There's nothing to withdraw at the moment.");
  try {
    const state = await pay.accountState({ accountId: me.stripeAccountId });
    if (!state.ready)
      throw new HttpError(409, "Your payout details aren't finished yet. Complete them and the money will be waiting.");
  } catch (e) {
    throw fromStripe(e, "Stripe wouldn't confirm your payout details");
  }

  const mine = await repo.where("applications", "userId", principal.userId);
  let sent = 0;
  let pence = 0;
  const refused = [];
  for (const a of mine) {
    const out = await payEarned(repo, pay, a, now, bill);
    if (out.paid) {
      sent++;
      pence += out.pence;
    } else if (out.why && out.why !== "nothing-owed") {
      refused.push(out.error || out.why);
    }
  }

  // Nothing moved, so this was not a withdrawal.
  //
  // payEarned deliberately swallows its failures — it is called during the
  // researcher's stage advance, where a problem at Stripe must not undo their work.
  // That is right there and wrong here: a person who pressed Withdraw needs to know
  // it did not happen, and "Withdrew £0.00 — on its way" is the worst possible answer,
  // because it says the money is coming when nothing was sent.
  if (pence === 0) {
    const why = refused[0] || "";
    // Stripe's own words are usually the most useful thing to pass on, with one
    // exception: "insufficient available funds" tells a participant nothing they can
    // act on, and its advice is to add funds with a test card — which is addressed to
    // whoever built the site, not to the person trying to get paid. Every transfer now
    // names the charge that funded it, so this should not happen; when it does, it
    // means the money for their place is still settling and no amount of trying again
    // in the next minute will change that.
    if (/insufficient (available )?funds/i.test(why)) {
      throw new HttpError(
        409,
        "The money for your reward is still clearing at the bank, which usually takes a couple of working days from when the researcher paid. " +
          "It's yours and it isn't going anywhere — try again in a day or two, or get in touch if it's still stuck after that."
      );
    }
    throw new HttpError(
      502,
      why
        ? `Your withdrawal didn't go through: ${why}. Nothing has left your balance — it's still yours to withdraw.`
        : "Your withdrawal didn't go through, and nothing has left your balance. Try again shortly, or get in touch if it keeps happening."
    );
  }

  return ok({
    sent,
    paid: pounds(pence),
    stillOwed: pounds(await owedTo(repo, principal.userId)),
    // Some of it moved and some did not: the person should hear about the rest.
    trouble: refused.slice(0, 2),
  });
}

/* ================= contact ================= */
/**
 * The form on the help page. It only ever sends to our own two addresses — the
 * sender picks which of the two by topic, never the address itself — so it cannot
 * be turned into a relay for someone else's post. What it can be turned into is a
 * tap on our own inbox, so there is a minute's cooldown per sender and a field no
 * person can see but a robot filling everything in will.
 *
 * The cooldown lives in memory, which means it is per instance and forgotten on a
 * restart. That is enough to stop a form being leant on, not enough to stop someone
 * determined; a real limit belongs at the front door.
 */
const CONTACT_TOPICS = ["general", "report"];
const CONTACT_WAIT_MS = 60 * 1000;
const contactSeen = new Map();

function contactTo(topic) {
  // These two were the other way round: a help-page enquiry went to partners@ and a
  // report of a problem went to info@. Neither belongs at a partnerships address — the
  // people writing in are a participant who cannot find a study and somebody raising a
  // concern about one, and partnerships is the one mailbox that will not know what to
  // do with either.
  //
  // Both default to info@ because that is the address that exists. A report deserves
  // its own mailbox, so REPORT_EMAIL points it at one as soon as there is one, without
  // a deploy.
  const general = process.env.CONTACT_EMAIL || "info@humainlabs.org";
  const report = process.env.REPORT_EMAIL || "info@humainlabs.org";
  return topic === "report" ? report : general;
}

async function contactSend({ body, mailer, now = Date.now() }) {
  const b = body || {};
  // The honeypot. A person never sees this field, so anything in it is a robot —
  // which is told the same thing a person is, and nothing is sent.
  if (V.str(b.website, "Website", { max: 200 })) return ok({ sent: true });

  const name = V.str(b.name, "Name", { required: true, max: 120 });
  const email = V.email(b.email, "Email", { required: true }).toLowerCase();
  const topic = V.oneOf(b.topic, "Topic", CONTACT_TOPICS, "general");
  const message = V.str(b.message, "Message", { required: true, max: 4000 });
  if (message.length < 10) throw new HttpError(400, "Tell us a little more than that — a sentence or two is plenty.");

  for (const [key, at] of contactSeen) if (now - at > CONTACT_WAIT_MS) contactSeen.delete(key);
  // Somebody we have not seen is not waiting for anything. Falling back to a zero
  // here would make `now` itself look like the gap, which holds up a first message
  // on any clock that starts near zero.
  const last = contactSeen.get(email);
  if (last !== undefined && now - last < CONTACT_WAIT_MS)
    throw new HttpError(429, "That's just been sent. Give it a minute before sending another.");

  if (!mailer) {
    // No mail service configured (local development only): take the message so the
    // form can be worked through end to end, and say plainly it went nowhere.
    if (process.env.DEV_SHOW_CODES === "1") {
      contactSeen.set(email, now);
      return ok({ sent: false, dev: true });
    }
    throw new HttpError(503, "We can't send email at the moment. Write to us directly and we'll pick it up.");
  }

  const subject = topic === "report" ? `Report via the help page — ${name}` : `Enquiry via the help page — ${name}`;
  await mailer.send({
    to: contactTo(topic),
    subject,
    // Their address cannot go in the From line — that is spoofing them — so it goes
    // in Reply-To, which is what makes hitting Reply write back to them, and in the
    // body as well for anything that ignores the header.
    replyTo: email,
    replyToName: name,
    text: `${name} <${email}> wrote from the help page:\n\n${message}\n\n— reply to ${email}`,
  });
  contactSeen.set(email, now);
  return ok({ sent: true });
}

module.exports = {
  // Exported so the projection can be tested directly: what must never leave the server
  // is worth a test that does not depend on routing.
  publicResearcher, PUBLIC_RESEARCHER_FIELDS,
  stripeEvent, payoutsReadyFrom, returnPlace, claimPlace, contactTo, payoutSession, payoutDetails, splitWholeName, clientIp,
  contactSend, studyForecast, studyMoneyView, dismissNotification, notificationsFor,
  billingState, billingSetup, billingConfirm, billingForget, exportMyData,
  payoutState, payoutSetup, payoutSweep, payoutReset, payEarned,
  idStart, identityEvent,
  publicData, network, me, verifyStart, verifyConfirm, fetchScholar, rorSearch, putProfile, createGroup, updateGroup, deleteGroup,
  createStudy, updateStudy, deleteStudy, studyApplicants, apply, myApplications, canEditGroup,
  health, statusData, roadmap, roadmapVote, endorseResearcher, resolveDoi, respondSupervision,
  registerAccount, signInAccount, signOutAccount, changePassword, resetStart, resetConfirm, putParticipant, withdrawApplication, rateApplication, advanceApplication, rejectApplication,
  participantEmailStart, participantEmailConfirm, deleteParticipant, deleteResearcherProfile, deleteAccount,
  putPhoto, deletePhoto, getPhoto,
};
