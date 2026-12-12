"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { memoryRepo } = require("../src/lib/repo");
const H = require("../src/lib/handlers");
const { getPrincipal } = require("../src/lib/auth");
const crypto = require("node:crypto");
const { verifyWebhook } = require("../src/lib/idcheck");
const { CATEGORIES } = require("../src/lib/moderation");

const seed = JSON.parse(fs.readFileSync(path.join(__dirname, "../scripts/seed-data.json"), "utf8"));
const fresh = () => memoryRepo(seed);

// Starting an experiment now needs payments configured and a card on file, because a
// place taken for nothing becomes a reward owed to a person that nobody was charged
// for. Tests about other things still have to get past that, so they use these.
const BILL = require("../src/lib/billing").stubBilling();
async function withCard(repo, userId) {
  const r = (await repo.all("researchers")).find((x) => x.userId === userId);
  if (r) await repo.upsert("researchers", { ...r, stripeCustomerId: "cus_test", cardPaymentMethodId: "pm_test" });
  return r;
}
const user = (id) => ({ userId: id, provider: "aad", details: id + "@example.com" });
const run = async (fn, ctx) => { try { return await fn(ctx); } catch (e) { return { status: e.status || 500, json: { error: e.message } }; } };
async function verifiedProfile(repo, id, over = {}) {
  const r = await H.putProfile({ repo, principal: user(id), body: profile({ handle: "h-" + id, ...over }) });
  await repo.upsert("researchers", { ...(await repo.get("researchers", r.json.id)), verified: { method: "institution-email", domain: "uni.ac.uk", at: "2026-09-01" }, idVerified: { at: "2026-09-02" } });
  return r.json;
}

// Crossref, without the network. Returns the paper the DOI names, so a test can prove
// the record comes from here and not from whatever the client sent.
const WORKS = {
  "10.1145/3313831.3376234": { title: "Technostress and the always-on worker", authorNames: ["Nwosu, A.", "Park, J."], venue: "CHI", year: 2024, citations: 137 },
  "10.1038/s41586-020-2649-2": { title: "Array programming with NumPy", authorNames: ["Harris, C. R.", "Millman, K. J."], venue: "Nature", year: 2020, citations: 9001 },
};
const { HttpError } = require("../src/lib/validate");
const crossref = async (doi) => {
  const w = WORKS[doi];
  if (!w) throw new HttpError(400, `Crossref has no record of ${doi}.`);
  return { doi, ...w, authors: w.authorNames.join(", "), url: "https://doi.org/" + doi, fetchedAt: "2026-11-24" };
};
const MONEY = { budget: 500, participantsWanted: 20, rewardEach: 20 };
const TL = () => ({ ...MONEY, eligibilityStart: soon(12), eligibilityEnd: soon(14), experimentStart: soon(15), experimentEnd: soon(20), validationEnd: soon(22), endDate: soon(23) });
const soon = (days = 10) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const participant = async (repo, id, over = {}) => {
  const r = await H.putParticipant({ repo, principal: user(id), body: { name: "Participant " + id, email: id + "@example.com", age: 30, country: "Kenya", ...over } });
  const existing = await repo.get("participants", r.json.id);
  if (!existing.emailVerified) await repo.upsert("participants", { ...existing, emailVerified: { email: existing.email, at: "2026-10-01" }, idVerified: { at: "2026-10-01" } });
  return r;
};
const applyBody = (studyId, over = {}) => ({ studyId, consent: true, ...over });
const profile = (over = {}) => ({ name: "Amrit Kaur", handle: "amrit-kaur", position: "PhD student", institution: "HumAIn", country: "United Kingdom", field: "Computer science", email: "amrit@example.com", bio: "Intrusion detection.", linkedin: "https://www.linkedin.com/in/amrit", ...over });

test("principal header is decoded", () => {
  const h = Buffer.from(JSON.stringify({ userId: "u1", identityProvider: "github", userDetails: "amrit" })).toString("base64");
  assert.equal(getPrincipal({ "x-ms-client-principal": h }).userId, "u1");
  assert.equal(getPrincipal({}), null);
});

test("participants get studies only; the directory and counts need a researcher profile", async () => {
  const repo = fresh();
  const pub = await H.publicData({ repo });
  // Counted from the seed, so the test doesn't go stale as its closing dates pass.
  const openInSeed = seed.studies.filter((x) => x.closesAt >= new Date().toISOString().slice(0, 10)).length;
  assert.equal(pub.json.studies.length, openInSeed);
  assert.ok(pub.json.studies.every((s) => s.trend && s.trend.weekly.length === 8 && s.trend.weekly.every((w) => w <= 1)));
  // Profiles set to public are listed to visitors, exactly as public groups are — but
  // never a private one, never an unverified one, and never with an email on it.
  const pubR = pub.json.researchers;
  assert.ok(pubR.length > 0 && pubR.length < seed.researchers.length, "some, not all");
  assert.ok(pubR.every((r) => r.visibility === "public" && r.verified));
  assert.ok(pubR.every((r) => !("email" in r) && !("userId" in r) && !("verification" in r) && !("endorsements" in r)));
  assert.ok(seed.researchers.some((r) => r.visibility !== "public"), "the seed has a private profile to exclude");
  assert.ok(!pubR.some((r) => r.visibility !== "public"));
  // Visitors only get public groups, with no member list
  assert.ok(pub.json.groups.every((g) => g.visibility === "public" && !("members" in g) && !("ownerId" in g)));
  // Global reach is open to everyone, as country counts only
  assert.equal(pub.json.reach.total, 35);
  assert.ok(pub.json.reach.byCountry["Nigeria"] > 0 && !("byStudy" in pub.json.reach));
  assert.equal(pub.json.studies.find((s) => s.id === "s4").researcherVerified.domain, "example.edu");
  assert.equal((await run(H.network, { repo, principal: user("p1") })).status, 403);
  await H.putProfile({ repo, principal: user("u1"), body: profile() });
  const net = await run(H.network, { repo, principal: user("u1") });
  assert.equal(net.json.stats.total, 35);
  assert.ok(net.json.researchers.every((x) => !("userId" in x) && !("verification" in x)));
});

test("verification: institution email only, code checked, lapses when institution changes", async () => {
  const repo = fresh(); const sent = [];
  const mailer = { send: async (m) => sent.push(m) };
  await H.putProfile({ repo, principal: user("u1"), body: profile() });
  assert.equal((await run(H.verifyStart, { repo, principal: user("u1"), body: { email: "me@gmail.com" }, mailer })).status, 400);
  assert.equal((await run(H.verifyStart, { repo, principal: user("u1"), body: { email: "a.kaur@warwick.ac.uk" }, mailer, now: 1000 })).status, 200);
  assert.equal((await run(H.verifyStart, { repo, principal: user("u1"), body: { email: "a.kaur@warwick.ac.uk" }, mailer, now: 2000 })).status, 429);
  const code = sent[0].text.match(/\d{6}/)[0];
  assert.equal((await run(H.verifyConfirm, { repo, principal: user("u1"), body: { code: "000000" === code ? "111111" : "000000" }, now: 3000 })).status, 400);
  const okRes = await run(H.verifyConfirm, { repo, principal: user("u1"), body: { code }, now: 4000 });
  assert.equal(okRes.json.verified.domain, "warwick.ac.uk");
  assert.ok(!("verification" in okRes.json));
  const moved = await run(H.putProfile, { repo, principal: user("u1"), body: profile({ institution: "Coventry University" }) });
  assert.equal(moved.json.verified, undefined);
});

test("expired codes are refused", async () => {
  const repo = fresh(); const sent = [];
  await H.putProfile({ repo, principal: user("u1"), body: profile() });
  await H.verifyStart({ repo, principal: user("u1"), body: { email: "a@uni.ac.uk" }, mailer: { send: async (m) => sent.push(m) }, now: 0 });
  const code = sent[0].text.match(/\d{6}/)[0];
  assert.equal((await run(H.verifyConfirm, { repo, principal: user("u1"), body: { code }, now: 16 * 60 * 1000 })).status, 400);
});

test("profile: sign-in required, linkedin validated, handle unique, then created and updated", async () => {
  const repo = fresh();
  assert.equal((await run(H.putProfile, { repo, principal: null, body: profile() })).status, 401);
  assert.equal((await run(H.putProfile, { repo, principal: user("u1"), body: profile({ linkedin: "https://example.com/me" }) })).status, 400);
  assert.equal((await run(H.putProfile, { repo, principal: user("u1"), body: profile({ handle: "amara-nwosu" }) })).status, 409);
  const created = await run(H.putProfile, { repo, principal: user("u1"), body: profile() });
  assert.equal(created.status, 201);
  const again = await run(H.putProfile, { repo, principal: user("u1"), body: profile({ institution: "Coventry University" }) });
  assert.equal(again.status, 200);
  assert.equal(again.json.id, created.json.id);
});

test("groups: need a profile, members must be registered, owner always kept", async () => {
  const repo = fresh();
  const base = { name: "Secure AI Lab", institution: "HumAIn", country: "United Kingdom", field: "Computer science", email: "lab@example.com", summary: "Safer AI systems.", about: "We study attacks on ML systems." };
  assert.equal((await run(H.createGroup, { repo, principal: user("u1"), body: base })).status, 403);
  await verifiedProfile(repo, "u1");
  assert.equal((await run(H.createGroup, { repo, principal: user("u1"), body: { ...base, members: [{ researcherId: "nobody" }] } })).status, 400);
  const g = await run(H.createGroup, { repo, principal: user("u1"), body: { ...base, members: [{ researcherId: "r5", role: "Collaborator" }], publications: [{ title: "Paper", authorNames: ["Amrit Kaur"], venue: "Journal of Big Data", year: 2023 }], openings: [{ type: "Postdoc", title: "Postdoc in AI security" }] } });
  assert.equal(g.status, 201);
  assert.equal(g.json.members[0].role, "Group lead");
  assert.equal(g.json.members.length, 2);
  // Removing the owner from members doesn't stick
  const u = await run(H.updateGroup, { repo, principal: user("u1"), params: { id: g.json.id }, body: { ...base, members: [] } });
  assert.equal(u.json.members.length, 1);
  // Someone else can't edit or delete it
  await H.putProfile({ repo, principal: user("u2"), body: profile({ handle: "someone-else", email: "x@example.com" }) });
  assert.equal((await run(H.updateGroup, { repo, principal: user("u2"), params: { id: g.json.id }, body: base })).status, 403);
  assert.equal((await run(H.deleteGroup, { repo, principal: user("u2"), params: { id: g.json.id } })).status, 403);
});

test("only verified researchers can post, and only their studies are shown to participants", async () => {
  const repo = fresh();
  await H.putProfile({ repo, principal: user("u1"), body: profile() });
  const body = { title: "Survey", description: "15 min", criteria: "18+", closesAt: "2099-01-01", ...TL() };
  assert.equal((await run(H.createStudy, { repo, principal: user("u1"), body })).status, 403);
  // An existing study whose researcher isn't verified is hidden and can't be applied to
  await repo.upsert("studies", { id: "sx", title: "Old", researcherId: (await H.me({ repo, principal: user("u1") })).json.researcher.id, postedAt: "2026-09-01" });
  assert.ok(!(await H.publicData({ repo })).json.studies.some((s) => s.id === "sx"));
  assert.equal((await run(H.apply, { repo, principal: user("p9"), body: { studyId: "sx", name: "A", email: "a@example.com", age: 30, country: "United Kingdom", consent: true } })).status, 404);
  const mine = (await H.network({ repo, principal: user("u1") })).json.myStudies;
  assert.ok(mine.find((s) => s.id === "sx").hidden);
});

test("trending: recent applications outrank older ones", () => {
  const { trendFor } = require("../src/lib/trending");
  const now = Date.parse("2026-09-20T12:00:00Z");
  const a = trendFor({ id: "a", postedAt: "2026-07-01" }, [{ studyId: "a", date: "2026-09-19" }, { studyId: "a", date: "2026-09-18" }], now);
  const b = trendFor({ id: "b", postedAt: "2026-07-01" }, [{ studyId: "b", date: "2026-08-01" }, { studyId: "b", date: "2026-08-02" }, { studyId: "b", date: "2026-08-03" }], now);
  assert.ok(a.score > b.score);
  assert.ok(a.rising && !b.rising);
  assert.equal(Math.max(...a.weekly), 1);
});

test("studies and applications: only the study owner sees applicants, one application per person", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  await participant(repo, "p1");
  const s = await H.createStudy({ repo, principal: user("u1"), body: { title: "Phishing awareness", description: "20 min survey", criteria: "18+", format: "Online", closesAt: soon(), ...TL() } });
  assert.equal(s.status, 201);
  const app = { studyId: s.json.id, name: "P One", email: "p1@example.com", age: 30, country: "Kenya", consent: true };
  assert.equal((await run(H.apply, { repo, principal: user("p1"), body: { ...app, consent: false } })).status, 400);
  assert.equal((await run(H.apply, { repo, principal: user("p1"), body: app })).status, 201);
  assert.equal((await run(H.apply, { repo, principal: user("p1"), body: app })).status, 409);
  assert.equal((await run(H.studyApplicants, { repo, principal: user("p1"), params: { id: s.json.id } })).status, 403);
  const list = await run(H.studyApplicants, { repo, principal: user("u1"), params: { id: s.json.id } });
  assert.equal(list.json.length, 1);
  assert.ok(!("userId" in list.json[0]));
  assert.equal((await H.myApplications({ repo, principal: user("p1") })).json.length, 1);
  await H.deleteStudy({ repo, principal: user("u1"), params: { id: s.json.id } });
  assert.equal((await H.myApplications({ repo, principal: user("p1") })).json.length, 0);
});

test("researcher accounts can't apply to studies", async () => {
  const repo = fresh();
  await H.putProfile({ repo, principal: user("u1"), body: profile() });
  // The study is made here with a date in the future rather than taken from the seed:
  // a seeded study closes as real time passes, and the apply handler would then answer
  // "closed" long before it got to the check this test is about.
  const owner = await verifiedProfile(repo, "u-owner");
  await repo.upsert("studies", {
    id: "s-open", publicId: "HLS-TEST-0001", researcherId: owner.id, title: "Survey", description: "15 min",
    criteria: "18+", closesAt: soon(30), status: "open", participantsWanted: 10, rewardEach: 5, budget: 100,
  });
  const r = await run(H.apply, { repo, principal: user("u1"), body: { studyId: "s-open", name: "A", email: "a@example.com", age: 30, country: "United Kingdom", consent: true } });
  assert.equal(r.status, 403);
  assert.match(r.json.error, /Researcher accounts can't apply/);
});

test("a study costs what its places cost, with the fee on top", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  const base = { title: "Survey", description: "15 min", criteria: "18+", closesAt: soon(3), ...TL() };
  const body = (over) => ({ ...base, ...over });

  // Places and the reward are still required — they are what the study commits to.
  assert.equal((await run(H.createStudy, { repo, principal: user("u1"), body: body({ participantsWanted: 0 }) })).status, 400);
  assert.equal((await run(H.createStudy, { repo, principal: user("u1"), body: body({ rewardEach: 0 }) })).status, 400);
  // Fractions of a penny are refused rather than rounded away.
  assert.equal((await run(H.createStudy, { repo, principal: user("u1"), body: body({ rewardEach: 20.005 }) })).status, 400);

  // The budget is no longer asked for: 5 places at £20 is £100 of rewards and £20 of
  // fee. A researcher who says what they want is told what it comes to, rather than
  // being asked for a total and told it does not fit.
  const made = await run(H.createStudy, { repo, principal: user("u1"), body: body({ budget: 1, participantsWanted: 5, rewardEach: 20 }) });
  assert.equal(made.status, 201);
  assert.equal(made.json.budget, 120, "the budget is worked out, not taken from what was sent");

  // Participants are told the reward and the number of places, never the total.
  const pub = (await H.publicData({ repo })).json.studies.find((x) => x.id === made.json.id);
  assert.equal(pub.rewardEach, 20);
  assert.equal(pub.participantsWanted, 5);
  assert.ok(!("budget" in pub));
});

test("what a posted study may still change, and what it may not", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  await participant(repo, "p1");
  const base = { title: "Survey", description: "15 min", criteria: "18+", closesAt: soon(3), ...TL() };
  const s = (await run(H.createStudy, { repo, principal: user("u1"), body: base })).json;
  const edit = (over) => run(H.updateStudy, { repo, principal: user("u1"), params: { id: s.id }, body: { ...base, ...over } });

  // A promise is a promise: the reward somebody applied for, and the dates they
  // planned around.
  assert.equal((await edit({ endDate: soon(90) })).status, 400);
  assert.equal((await edit({ validationEnd: soon(80) })).status, 400);
  assert.equal((await edit({ rewardEach: 5 })).status, 400);

  // Places are not a promise. Nothing has been paid for them, so opening more costs
  // nothing until somebody takes one — and a study recruiting well should not need
  // to be posted again.
  const more = await edit({ participantsWanted: 40 });
  assert.equal(more.status, 200);
  assert.equal(more.json.participantsWanted, 40);
  assert.equal(more.json.budget, 40 * 20 * 1.2, "the total follows the places");

  // Closing places again is fine while nobody has taken them.
  assert.equal((await edit({ participantsWanted: 3 })).status, 200);

  // But not once somebody is in the middle of the study on the strength of one.
  const a = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(s.id) })).json;
  await withCard(repo, "u1");
  for (let i = 0; i < 2; i++) await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id } , bill: BILL });
  const shrink = await edit({ participantsWanted: 0 });
  assert.equal(shrink.status, 400);
  assert.match(shrink.json.error, /already started/);

  // Everything else about the study still changes, and the fixed values survive.
  const saved = await edit({ title: "Survey, revised", experimentStart: soon(16) });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.title, "Survey, revised");
  assert.equal(saved.json.endDate, s.endDate);
  assert.equal(saved.json.rewardEach, s.rewardEach);
});

test("studies need a full timeline in order", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  const base = { title: "Survey", description: "15 min", criteria: "18+", closesAt: soon(3) };
  const missing = { ...TL() }; delete missing.validationEnd;
  assert.equal((await run(H.createStudy, { repo, principal: user("u1"), body: { ...base, ...missing } })).status, 400);
  const backwards = { ...TL(), experimentEnd: soon(5) };
  assert.equal((await run(H.createStudy, { repo, principal: user("u1"), body: { ...base, ...backwards } })).status, 400);
  assert.equal((await run(H.createStudy, { repo, principal: user("u1"), body: { ...base, ...TL() } })).status, 201);
});

test("studies need a future closing date, and closed studies disappear", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  const base = { title: "Survey", description: "15 min", criteria: "18+" };
  assert.equal((await run(H.createStudy, { repo, principal: user("u1"), body: base })).status, 400);
  assert.equal((await run(H.createStudy, { repo, principal: user("u1"), body: { ...base, closesAt: "2020-01-01", ...TL() } })).status, 400);
  const s = await run(H.createStudy, { repo, principal: user("u1"), body: { ...base, closesAt: soon(3), ...TL() } });
  assert.equal(s.status, 201);
  await repo.upsert("studies", { ...s.json, closesAt: "2020-01-01", ...TL() });
  assert.ok(!(await H.publicData({ repo })).json.studies.some((x) => x.id === s.json.id));
  assert.equal((await run(H.apply, { repo, principal: user("p1"), body: { studyId: s.json.id, name: "A", email: "a@example.com", age: 30, country: "United Kingdom", consent: true } })).status, 410);
});

test("profile links: Google Scholar must be a Scholar profile URL", async () => {
  const repo = fresh();
  assert.equal((await run(H.putProfile, { repo, principal: user("u1"), body: profile({ scholar: "https://example.com/me" }) })).status, 400);
  const okRes = await run(H.putProfile, { repo, principal: user("u1"), body: profile({ scholar: "https://scholar.google.com/citations?user=ABC123def", orcid: "0000-0002-1825-0097" }) });
  assert.equal(okRes.json.orcid, "0000-0002-1825-0097");
});

test("group citations can't be typed in; they come from members' own figures", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  const base = { name: "Lab", institution: "HumAIn", country: "United Kingdom", field: "Computer science", email: "lab@example.com", summary: "s", about: "a", citations: 999999 };
  const g = await run(H.createGroup, { repo, principal: user("u1"), body: base });
  assert.equal(g.status, 201);
  assert.equal(g.json.citations, undefined);
  const u = await run(H.updateGroup, { repo, principal: user("u1"), params: { id: g.json.id }, body: base });
  assert.equal(u.json.citations, undefined);
});

test("groups get a permanent, checkable public ID and can carry a ROR ID", async () => {
  const { isGroupId } = require("../src/lib/ids");
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  const base = { name: "Lab", institution: "University of Manchester", country: "United Kingdom", field: "Human–computer interaction", email: "lab@example.com", summary: "s", about: "a" };
  assert.equal((await run(H.createGroup, { repo, principal: user("u1"), body: { ...base, ror: "not-a-ror" } })).status, 400);
  const g = await run(H.createGroup, { repo, principal: user("u1"), body: { ...base, ror: "https://ror.org/027m9bs27", rorName: "University of Manchester" } });
  assert.match(g.json.publicId, /^HLG-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{2}$/);
  assert.ok(isGroupId(g.json.publicId));
  assert.equal(g.json.ror, "027m9bs27");
  // the ID survives edits
  const u = await run(H.updateGroup, { repo, principal: user("u1"), params: { id: g.json.id }, body: base });
  assert.equal(u.json.publicId, g.json.publicId);
});

test("the lookups a profile is built from work before that profile exists", async () => {
  const repo = fresh();
  const http = async () => ({ items: [{ id: "https://ror.org/027m9bs27", names: [{ value: "Manchester Uni", types: ["alias"] }, { value: "University of Manchester", types: ["ror_display"] }],
    locations: [{ geonames_details: { name: "Manchester", country_name: "United Kingdom" } }] }] });
  // Signed out, neither is anyone's to use.
  assert.equal((await run(H.rorSearch, { repo, principal: null, query: "manchester", http })).status, 401);
  assert.equal((await run(H.resolveDoi, { repo, principal: null, query: "10.1038/s41586-020-2649-2", crossref })).status, 401);

  // Signed in with nothing saved yet: both have to work, or the form can never be
  // filled in — the institution is required, and publications are DOIs only.
  const newcomer = user("newcomer");
  assert.equal((await H.me({ repo, principal: newcomer })).json.researcher, null);
  const r = await run(H.rorSearch, { repo, principal: newcomer, query: "manchester", http });
  assert.deepEqual(r.json.results[0], { ror: "027m9bs27", name: "University of Manchester", country: "United Kingdom", city: "Manchester" });
  const d = await run(H.resolveDoi, { repo, principal: newcomer, query: "10.1038/s41586-020-2649-2", crossref });
  assert.equal(d.json.title, "Array programming with NumPy");

  const down = async () => { throw new Error("offline"); };
  assert.equal((await run(H.rorSearch, { repo, principal: newcomer, query: "x", http: down })).status, 502);
});

test("standard lists: choices must come from the list, but capitalisation doesn't matter", async () => {
  const repo = fresh();
  assert.equal((await run(H.putProfile, { repo, principal: user("u1"), body: profile({ field: "Cybersecurity" }) })).status, 400);
  assert.equal((await run(H.putProfile, { repo, principal: user("u1"), body: profile({ position: "Wizard" }) })).status, 400);
  const created = await run(H.putProfile, { repo, principal: user("u1"), body: profile({ field: "computer SCIENCE", country: "united kingdom", position: "professor" }) });
  assert.equal(created.status, 201);
  assert.equal(created.json.field, "Computer science");
  assert.equal(created.json.country, "United Kingdom");
  assert.equal(created.json.position, "Professor");
});

test("the web and API copies of the standard lists match", () => {
  const vm = require("node:vm");
  const src = fs.readFileSync(path.join(__dirname, "../../web/src/lib/lists.js"), "utf8").replace(/export const/g, "const");
  const ctx = {};
  vm.runInNewContext(src + ";__out = { FIELDS, POSITIONS, COUNTRY_NAMES };", ctx);
  const api = require("../src/lib/lists");
  // Compared as JSON: arrays from the vm context have a different prototype, so deepEqual would reject them.
  const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));
  same(ctx.__out.FIELDS, api.FIELDS);
  same(ctx.__out.POSITIONS, api.POSITIONS);
  same(ctx.__out.COUNTRY_NAMES, api.COUNTRY_NAMES);
});

test("the web and API copies of the date shifter match, and move the seed to today", () => {
  const vm = require("node:vm");
  const src = fs
    .readFileSync(path.join(__dirname, "../../web/src/lib/freshen.js"), "utf8")
    .replace(/export (const|function)/g, "$1");
  const ctx = {};
  vm.runInNewContext(src + ";__out = freshen;", ctx);
  const { freshen, ANCHOR } = require("../src/lib/freshen");

  const sample = { closesAt: "2026-11-15", at: "2026-12-01T09:30:00.000Z", field: "Psychology", n: 3 };
  const far = Date.parse("2028-04-07T18:00:00Z");
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.__out(sample, far))), freshen(sample, far));

  // Whatever day the demo is opened on, a study that closed a fortnight before the anchor
  // is still a fortnight in the past, and one that closed after it is still to come.
  const today = new Date(far).toISOString().slice(0, 10);
  const moved = freshen({ past: "2026-11-15", future: "2026-12-20" }, far);
  assert.ok(moved.past < today, moved.past);
  assert.ok(moved.future > today, moved.future);
  // Nothing moves on the day the seed was written.
  assert.deepEqual(freshen(sample, Date.parse(ANCHOR + "T23:00:00Z")), sample);
  assert.equal(freshen({ note: "no dates here" }, far).note, "no dates here");
});

test("registering and signing in with an email address and a password", async () => {
  process.env.AUTH_SECRET = "test-secret-at-least-16-chars";
  const A = require("../src/lib/accounts");
  const repo = fresh();

  const reg = await H.registerAccount({ repo, body: { email: " Amrit@Example.com ", password: "correct horse battery", name: "Amrit Kaur" } });
  assert.equal(reg.status, 201);
  assert.match(reg.cookie, /^humain_session=.+; Path=\/; HttpOnly; SameSite=Lax;/);
  // The password is never stored, and never comes back.
  const stored = await repo.get("accounts", (await repo.all("accounts"))[0].id);
  assert.ok(stored.password.startsWith("scrypt$"));
  assert.ok(!stored.password.includes("correct horse battery"));
  assert.equal(stored.email, "amrit@example.com");
  assert.equal(JSON.stringify(reg.json).includes("correct horse"), false);
  assert.equal(JSON.stringify(reg.json).includes(stored.password), false);

  // The cookie signs the caller in, and the rest of the API treats them like anyone else.
  const token = reg.cookie.split(";")[0].split("=")[1];
  const who = getPrincipal({ cookie: `a=b; humain_session=${token}` });
  assert.equal(who.provider, "password");
  assert.equal(who.details, "amrit@example.com");
  assert.equal((await H.me({ repo, principal: who })).json.user.name, "amrit@example.com");

  // A tampered signature is no signature at all.
  assert.equal(getPrincipal({ cookie: "humain_session=" + token.slice(0, -4) + "aaaa" }), null);
  assert.equal(getPrincipal({ cookie: "humain_session=" + token.split(".")[0] }), null);
  // And an expired one has expired.
  const old = A.signSession({ id: "x", email: "a@b.c" }, Date.now() - 40 * 86400000);
  assert.equal(A.readSession(old), null);

  // Registering twice with the same address is refused, whatever the case.
  const again = await run(H.registerAccount, { repo, body: { email: "AMRIT@example.com", password: "a different long one", name: "Someone" } });
  assert.equal(again.status, 400);
  assert.match(again.json.error, /already an account/);

  // A wrong password and an unknown address give the same answer, so the form can't be
  // used to find out who has registered.
  const wrong = await run(H.signInAccount, { repo, body: { email: "amrit@example.com", password: "not the password" } });
  const absent = await run(H.signInAccount, { repo, body: { email: "nobody@example.com", password: "not the password" } });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.json, absent.json);

  const inAgain = await H.signInAccount({ repo, body: { email: "amrit@example.com", password: "correct horse battery" } });
  assert.equal(inAgain.status, 200);
  assert.ok(A.readSession(inAgain.cookie.split(";")[0].split("=")[1]));

  // Short and obvious passwords are refused.
  for (const password of ["short", "password123456", "12345678901"]) {
    const r = await run(H.registerAccount, { repo, body: { email: "new@example.com", password, name: "New" } });
    assert.equal(r.status, 400, password);
  }

  // Signing out clears the cookie.
  assert.match((await H.signOutAccount()).cookie, /humain_session=; .*Max-Age=0/);

  // Changing it needs the old one, and only works on a password account.
  const nope = await run(H.changePassword, { repo, principal: who, body: { current: "wrong", password: "another long phrase" } });
  assert.equal(nope.status, 401);
  await H.changePassword({ repo, principal: who, body: { current: "correct horse battery", password: "another long phrase" } });
  assert.equal((await run(H.signInAccount, { repo, body: { email: "amrit@example.com", password: "correct horse battery" } })).status, 401);
  assert.equal((await H.signInAccount({ repo, body: { email: "amrit@example.com", password: "another long phrase" } })).status, 200);
  const viaGithub = await run(H.changePassword, { repo, principal: user("gh-1"), body: { current: "x", password: "another long phrase" } });
  assert.equal(viaGithub.status, 400);
});

test("every endpoint guards itself, because the platform no longer does", () => {
  // The hosting platform used to require a Microsoft or GitHub session on /api/*. It
  // cannot see a password session, so that gate would have locked those accounts out of
  // the whole API — it is gone, and every handler answers for itself instead. This test is
  // what keeps that true: a new endpoint that checks nobody fails here rather than in
  // production.
  const src = fs.readFileSync(path.join(__dirname, "../src/lib/handlers.js"), "utf8");
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, "../../web/public/staticwebapp.config.json"), "utf8"));
  const api = config.routes.find((r) => r.route === "/api/*");
  assert.deepEqual(api && api.allowedRoles, ["anonymous"], "/api/* must reach the API for password sessions to work");

  // Endpoints that are meant to answer anyone, and why.
  const open = {
    health: "says what the deployment can do, in booleans",
    statusData: "the public status page",
    roadmap: "public vote counts",
    publicData: "the public study and researcher lists",
    getPhoto: "checks the profile's own visibility",
    registerAccount: "you cannot be signed in to register",
    signInAccount: "nor to sign in",
    signOutAccount: "signing out needs nothing",
    contactSend: "the help page form: writing to us cannot require an account",
    resetStart: "a forgotten password means no session",
    resetConfirm: "likewise",
    identityEvent: "the identity provider's webhook, checked by signature",
    stripeEvent: "Stripe's money and account webhook, checked by signature",
    contactTo: "works out an address from a topic; reads nothing",
    clientIp: "cleans up an address string; touches nothing",
    splitWholeName: "splits a name; touches nothing",
    payoutsReadyFrom: "reads a capability out of an event; touches nothing",
    publicResearcher: "a projection, not an endpoint",
    returnPlace: "internal, called by the withdrawal that already checked who is asking",
    claimPlace: "internal, called by the advance that already checked who is asking",
    idWebhook: "the identity provider's webhook, checked by signature",
  };

  const starts = [...src.matchAll(/^(?:async )?function ([A-Za-z0-9_]+)\s*\(/gm)].map((m) => [m[1], m.index]);
  const body = (name) => {
    const i = starts.findIndex((x) => x[0] === name);
    if (i < 0) return "";
    return src.slice(starts[i][1], i + 1 < starts.length ? starts[i + 1][1] : src.length);
  };
  const routed = new Set([...fs.readFileSync(path.join(__dirname, "../src/index.js"), "utf8").matchAll(/H\.([A-Za-z0-9_]+)/g)].map((m) => m[1]));
  assert.ok(routed.size > 30, "the route list should have been read");

  const unguarded = [];
  for (const name of routed) {
    if (open[name]) continue;
    const b = body(name);
    // mustBeParticipant throws 403 for anyone without participant details, so it is a
    // guard. It was missing here, and payoutState only passed because it happens to
    // touch principal.userId as well — a detector that misses a real guard will one day
    // pass an endpoint that has none.
    if (!/needUser\(|needResearcher\(|needParticipant\(|mustBeParticipant\(|ownApplication\(|voterKey\(|principal\.userId/.test(b)) unguarded.push(name);
  }
  assert.deepEqual(unguarded, [], "these endpoints check nobody: " + unguarded.join(", "));

  // The dev server mirrors the same routes, so the preview and the deployment agree.
  const dev = fs.readFileSync(path.join(__dirname, "../scripts/dev-server.js"), "utf8");
  for (const name of ["registerAccount", "signInAccount", "resetStart", "resetConfirm", "respondSupervision", "contactSend"])
    assert.ok(dev.includes("H." + name), name + " is missing from the preview server");
});

test("sessions can be signed without anyone setting a secret", () => {
  const A = require("../src/lib/accounts");
  const had = { auth: process.env.AUTH_SECRET, cosmos: process.env.COSMOS_KEY };
  delete process.env.AUTH_SECRET;
  delete process.env.COSMOS_KEY;
  assert.equal(A.secret(), null, "with nothing configured at all there is no key");

  // Every deployment has a database key, because nothing works without one.
  process.env.COSMOS_KEY = "a-cosmos-primary-key-value";
  const fallback = A.secret();
  assert.equal(typeof fallback, "string");
  assert.ok(fallback.length >= 32);
  assert.equal(A.secret(), fallback, "it has to be the same key on the next request");
  // One-way: a cookie signed with it gives nothing away about the database.
  assert.equal(fallback.includes("a-cosmos-primary-key-value"), false);
  // And a session signed with it works.
  const token = A.signSession({ id: "acct", email: "a@b.co", sessions: 0 });
  assert.equal(A.readSession(token).details, "a@b.co");

  // An explicit setting still wins, so a deployment can pin its own.
  process.env.AUTH_SECRET = "an-explicit-secret-value";
  assert.equal(A.secret(), "an-explicit-secret-value");
  // Which means a session signed with the derived key stops working once one is pinned.
  assert.equal(A.readSession(token), null);

  if (had.auth) process.env.AUTH_SECRET = had.auth;
  else delete process.env.AUTH_SECRET;
  if (had.cosmos) process.env.COSMOS_KEY = had.cosmos;
  else delete process.env.COSMOS_KEY;
});

test("the API says what this deployment can do, without saying how", async () => {
  process.env.AUTH_SECRET = "test-secret-at-least-16-chars";
  process.env.DEV_SHOW_CODES = "1";
  const withMail = await H.health({ mailer: { send: async () => {} } });
  assert.deepEqual(withMail.json.features, { passwords: true, email: true, codesShown: true });
  const without = await H.health({});
  assert.equal(without.json.features.email, false);
  // No secret and no connection string ever travel with it.
  assert.equal(JSON.stringify(withMail.json).includes("test-secret"), false);

  delete process.env.AUTH_SECRET;
  assert.equal((await H.health({})).json.features.passwords, false);
  // And with passwords off, the forms say what to do instead of naming a setting.
  const repo = fresh();
  const r = await run(H.signInAccount, { repo, body: { email: "a@b.co", password: "whatever it is" } });
  assert.equal(r.status, 503);
  assert.match(r.json.error, /Microsoft or GitHub/);
  assert.equal(/AUTH_SECRET|env|setting/i.test(r.json.error), false);
  process.env.AUTH_SECRET = "test-secret-at-least-16-chars";

  // With no mailer and no dev codes, asking for a reset says how to get help.
  delete process.env.DEV_SHOW_CODES;
  await H.registerAccount({ repo, body: { email: "a@b.co", password: "a long enough one", name: "A" } });
  const noMail = await run(H.resetStart, { repo, body: { email: "a@b.co" } });
  assert.equal(noMail.status, 503);
  assert.match(noMail.json.error, /Get in touch/);
  process.env.DEV_SHOW_CODES = "1";
});

test("no handler falls over on a default it was never given", async () => {
  // The preview server injects stand-ins for the outside world — the DOI registry, the ROR
  // registry — so a default parameter naming something that doesn't exist is invisible
  // locally and a 500 in deployment. That is exactly how the institution search shipped
  // broken. Call each handler the way the deployed route does, with nothing injected, and
  // insist the failure is never a ReferenceError.
  const principal = user("u-x");
  // A repo of its own for each one, so a handler that writes can't disturb another test.
  const ctxFor = () => ({ repo: fresh(), principal, params: { id: "x" }, query: "Coventry", body: {}, mailer: null });
  // identityEvent/idWebhook are driven by a signed webhook rather than a route, and
  // statusData keeps a throttle outside any repo, so calling it here would disturb the
  // test that checks the throttle. Neither takes an injected default, so neither is at
  // risk of the fault this test is for.
  const skip = new Set(["identityEvent", "idWebhook", "statusData"]);
  const names = [...fs.readFileSync(path.join(__dirname, "../src/index.js"), "utf8").matchAll(/H\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
  const broken = [];
  for (const name of new Set(names)) {
    if (skip.has(name) || typeof H[name] !== "function") continue;
    try {
      await H[name](ctxFor());
    } catch (e) {
      // HttpError is the handler doing its job. A ReferenceError or TypeError is not.
      if (e instanceof ReferenceError || (e instanceof TypeError && !/repo|principal/.test(e.message))) broken.push(`${name}: ${e.message}`);
    }
  }
  assert.deepEqual(broken, [], "these would be a 500 in deployment: " + broken.join("; "));
});

test("the institution search reads what the ROR registry actually returns", async () => {
  // A v2 response, in the shape the registry documents.
  const payload = {
    items: [
      {
        id: "https://ror.org/01a77tt86",
        names: [
          { value: "Coventry Univ.", types: ["alias"] },
          { value: "Coventry University", types: ["ror_display", "label"] },
        ],
        locations: [{ geonames_details: { name: "Coventry", country_name: "United Kingdom" } }],
      },
      // Everything optional missing: it should be dropped, not crash.
      { id: "https://ror.org/02nomissing", names: [], locations: [] },
      { names: [{ value: "No id here", types: ["ror_display"] }] },
    ],
  };
  let asked = "";
  const http = async (url) => {
    asked = url;
    return payload;
  };
  const res = await H.rorSearch({ principal: user("u-x"), query: "Coventry University", http });
  assert.match(asked, /^https:\/\/api\.ror\.org\/v2\/organizations\?query=Coventry%20University$/);
  assert.deepEqual(res.json.results, [
    { ror: "01a77tt86", name: "Coventry University", country: "United Kingdom", city: "Coventry" },
  ]);

  // A registry that is down, slow or answering with nonsense is a 502, never a 500.
  for (const bad of [async () => { throw new Error("ENOTFOUND"); }, async () => { throw new Error("504 from api.ror.org"); }]) {
    const r = await run(H.rorSearch, { principal: user("u-x"), query: "x", http: bad });
    assert.equal(r.status, 502);
    assert.match(r.json.error, /Couldn't reach the ROR registry/);
  }
  // And signing in is still required.
  assert.equal((await run(H.rorSearch, { principal: null, query: "x", http })).status, 401);
});

test("the API makes the containers it needs rather than assuming they are there", async () => {
  // A deployment whose template ran before a container was added would otherwise fail on
  // first use, and fail obscurely: a read against a missing container comes back as "no
  // such document". Stand in a fake Cosmos client and watch what the repo asks for.
  const made = { databases: [], containers: [] };
  const container = {
    items: { upsert: async (d) => ({ resource: d }), query: () => ({ fetchAll: async () => ({ resources: [] }) }) },
    item: () => ({ read: async () => ({ resource: null }), delete: async () => {} }),
  };
  const fake = {
    CosmosClient: class {
      constructor() {
        this.databases = {
          createIfNotExists: async ({ id }) => {
            made.databases.push(id);
            return {
              database: {
                containers: {
                  createIfNotExists: async (spec) => {
                    made.containers.push(spec);
                    return { container };
                  },
                },
              },
            };
          },
        };
      }
    },
  };
  const key = require.resolve("@azure/cosmos");
  const had = require.cache[key];
  require.cache[key] = { id: key, filename: key, loaded: true, exports: fake };
  try {
    delete require.cache[require.resolve("../src/lib/repo")];
    const { cosmosRepo, PARTITION } = require("../src/lib/repo");
    process.env.COSMOS_DATABASE = "humain";
    const repo = cosmosRepo();

    await repo.get("accounts", "x");
    assert.deepEqual(made.databases, ["humain"]);
    assert.deepEqual(made.containers, [{ id: "accounts", partitionKey: { paths: ["/id"] } }]);

    // Once per container per process, not once per call.
    await repo.get("accounts", "y");
    await repo.upsert("accounts", { id: "z" });
    assert.equal(made.containers.length, 1);

    // Applications are partitioned by study, and that has to survive this.
    await repo.all("applications");
    assert.deepEqual(made.containers[1], { id: "applications", partitionKey: { paths: ["/studyId"] } });

    // Every container the code knows about can be made.
    for (const name of Object.keys(PARTITION)) await repo.all(name);
    assert.equal(made.containers.length, Object.keys(PARTITION).length);
    await assert.rejects(() => repo.all("not-a-container"));
  } finally {
    if (had) require.cache[key] = had;
    else delete require.cache[key];
    delete require.cache[require.resolve("../src/lib/repo")];
  }
});

test("a profile can never be saved onto another account's record", async () => {
  const repo = fresh();
  const made = await verifiedProfile(repo, "u-owner", { name: "The Owner" });

  // The lookup is by identity, and an empty identity matches nobody rather than everybody.
  // The seeded profiles carry an empty userId, so a blank lookup would hand one over.
  await repo.upsert("researchers", { ...made, userId: "" });
  const blank = await H.me({ repo, principal: { userId: "", provider: "password", details: "x@y.z" } });
  assert.equal(blank.json.researcher, null);
  const alsoBlank = await H.me({ repo, principal: { provider: "password", details: "x@y.z" } });
  assert.equal(alsoBlank.json.researcher, null);

  // Two people registering one after the other keep their own records.
  await H.putProfile({ repo, principal: user("u-one"), body: profile({ name: "One", handle: "one" }) });
  await H.putProfile({ repo, principal: user("u-two"), body: profile({ name: "Two", handle: "two" }) });
  const one = await H.me({ repo, principal: user("u-one") });
  const two = await H.me({ repo, principal: user("u-two") });
  assert.equal(one.json.researcher.name, "One");
  assert.equal(two.json.researcher.name, "Two");
  assert.notEqual(one.json.researcher.id, two.json.researcher.id);

  // Editing again stays on your own record, and keeps what was already on it.
  await H.putProfile({ repo, principal: user("u-one"), body: profile({ name: "One Edited", handle: "one" }) });
  assert.equal((await H.me({ repo, principal: user("u-one") })).json.researcher.name, "One Edited");
  assert.equal((await H.me({ repo, principal: user("u-two") })).json.researcher.name, "Two");
});

test("a session in use keeps going rather than running out mid-task", async () => {
  process.env.AUTH_SECRET = "test-secret-at-least-16-chars";
  const A = require("../src/lib/accounts");
  const repo = fresh();
  const t0 = Date.parse("2026-12-05T10:00:00Z");
  await H.registerAccount({ repo, body: { email: "slide@example.com", password: "a long enough one", name: "Slide" }, now: t0 });
  const signedIn = await H.signInAccount({ repo, body: { email: "slide@example.com", password: "a long enough one" }, now: t0 });
  const first = A.readSession(signedIn.cookie.split(";")[0].split("=")[1], t0);

  // A fresh session is not reissued on every page load; there is nothing to gain.
  assert.equal((await H.me({ repo, principal: first })).cookie, undefined);

  // Once a good part of its life has gone, using the site renews it.
  const late = { ...first, expiresAt: t0 + 2 * 86400000 };
  const renewed = await H.me({ repo, principal: late });
  assert.ok(renewed.cookie, "a session near its end should come back refreshed");
  const next = A.readSession(renewed.cookie.split(";")[0].split("=")[1], t0);
  assert.ok(next.expiresAt > late.expiresAt, "and with longer to run than before");
  assert.equal(next.userId, first.userId);
  assert.equal(next.sessions, first.sessions);

  // A Microsoft or GitHub session is the platform's to renew, not ours.
  assert.equal((await H.me({ repo, principal: user("gh-1") })).cookie, undefined);
});

test("a cookie the server won't honour is reported so it can be cleared", () => {
  process.env.AUTH_SECRET = "test-secret-at-least-16-chars";
  const A = require("../src/lib/accounts");
  const { deadSession } = require("../src/lib/auth");
  const good = A.signSession({ id: "acct-1", email: "k@example.com" });

  // Nothing sent, nobody signed in: there is no cookie to clear.
  assert.equal(deadSession({ cookie: "" }, null), false);
  assert.equal(deadSession({}, null), false);

  // A working session is left alone.
  const headers = { cookie: `${A.COOKIE}=${good}` };
  assert.equal(deadSession(headers, getPrincipal(headers)), false);

  // A forged, run-out, or differently-signed cookie signs nobody in. Without this it
  // would go back up with every call for the month it was given, and the person would
  // see a site that looks signed out while the browser keeps carrying a dead ticket.
  for (const token of ["bogus.signature", "", `${good}x`, "not-even-two-parts"]) {
    const h = { cookie: `${A.COOKIE}=${token}` };
    const who = getPrincipal(h);
    if (token === "") continue; // an already-cleared cookie carries no value
    assert.equal(who, null, `${token} should sign nobody in`);
    assert.equal(deadSession(h, who), true, `${token} should be reported as dead`);
  }

  // A provider session alongside a stale cookie is still a signed-in caller, so the
  // cookie is not the server's to clear out from under them.
  const both = { "x-ms-client-principal": Buffer.from(JSON.stringify({ userId: "gh-9" })).toString("base64"), cookie: `${A.COOKIE}=bogus.signature` };
  assert.equal(deadSession(both, getPrincipal(both)), false);
});

test("both servers clear a session they have stopped honouring", () => {
  // The clearing lives in the request wrapper rather than in a handler, so it is easy
  // for one server to grow it and the other not to. Checked as text because starting
  // Azure Functions and the preview server for one line each is not worth it.
  const fs = require("node:fs");
  for (const f of ["../src/index.js", "../scripts/dev-server.js"]) {
    const src = fs.readFileSync(path.join(__dirname, f), "utf8");
    assert.match(src, /deadSession\(/, `${f} should notice a cookie that signs nobody in`);
    assert.match(src, /sessionIsLive\(/, `${f} should check the session against the account`);
    assert.match(src, /sessionCookie\(""\)/, `${f} should clear a spent session`);
  }
});

test("an account stops answering after a run of wrong passwords", async () => {
  process.env.AUTH_SECRET = "test-secret-at-least-16-chars";
  const repo = fresh();
  const t0 = Date.parse("2026-12-05T10:00:00Z");
  await H.registerAccount({ repo, body: { email: "lock@example.com", password: "the right password", name: "Lock" }, now: t0 });
  const wrong = (now) => run(H.signInAccount, { repo, body: { email: "lock@example.com", password: "not the password" }, now });
  const right = (now) => run(H.signInAccount, { repo, body: { email: "lock@example.com", password: "the right password" }, now });

  // Four wrong answers are just wrong answers.
  for (let i = 0; i < 4; i++) assert.equal((await wrong(t0)).status, 401, "guess " + i);
  // Getting it right clears the slate rather than carrying the count forward.
  assert.equal((await right(t0)).status, 200);
  assert.equal((await repo.get("accounts", (await repo.all("accounts"))[0].id)).failed, null);

  // Five in a row, and it stops answering.
  for (let i = 0; i < 5; i++) await wrong(t0);
  const locked = await right(t0);
  assert.equal(locked.status, 429, "the right password should not get in during the wait");
  assert.match(locked.json.error, /Try again in \d+ seconds, or reset your password/);

  // A second run of guesses, once the first wait has passed, waits longer than the first.
  for (let i = 0; i < 5; i++) await wrong(t0 + 61000);
  assert.match((await right(t0 + 61000)).json.error, /5 minutes/);

  // The wait passes and the right password gets in, which clears the history: someone who
  // mistypes theirs on a bad day is not treated as an attacker for ever.
  assert.equal((await right(t0 + 400000)).status, 200);
  assert.equal((await repo.get("accounts", (await repo.all("accounts"))[0].id)).failed, null);

  // Proving you can read the mailbox beats waiting: a reset clears the lock.
  process.env.DEV_SHOW_CODES = "1";
  for (let i = 0; i < 5; i++) await wrong(t0 + 400000);
  assert.equal((await right(t0 + 400000)).status, 429);
  const started = await H.resetStart({ repo, body: { email: "lock@example.com" }, now: t0 + 400000 });
  await H.resetConfirm({ repo, body: { email: "lock@example.com", code: started.json.devCode, password: "a different password" }, now: t0 + 401000 });
  assert.equal((await run(H.signInAccount, { repo, body: { email: "lock@example.com", password: "a different password" }, now: t0 + 401000 })).status, 200);

  // An address with no account is never locked, since that would say it exists.
  for (let i = 0; i < 8; i++) {
    const r = await run(H.signInAccount, { repo, body: { email: "nobody@example.com", password: "guessing" }, now: t0 });
    assert.equal(r.status, 401, "guess " + i);
  }
});

test("resetting a forgotten password", async () => {
  process.env.AUTH_SECRET = "test-secret-at-least-16-chars";
  process.env.DEV_SHOW_CODES = "1";
  const A = require("../src/lib/accounts");
  const repo = fresh();
  await H.registerAccount({ repo, body: { email: "amrit@example.com", password: "the first password", name: "Amrit" } });
  const first = await H.signInAccount({ repo, body: { email: "amrit@example.com", password: "the first password" } });
  const oldToken = first.cookie.split(";")[0].split("=")[1];

  // Asking about an address with no account says exactly what asking about one with an
  // account says, and sends nothing.
  const sent = [];
  const mailer = { send: async (m) => sent.push(m) };
  const stranger = await H.resetStart({ repo, body: { email: "nobody@example.com" }, mailer });
  assert.deepEqual(stranger.json, { sent: true, email: "nobody@example.com" });
  assert.equal(sent.length, 0);

  const start = await H.resetStart({ repo, body: { email: "AMRIT@example.com" }, mailer });
  assert.deepEqual(start.json, { sent: true, email: "amrit@example.com" });
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /\b\d{6}\b/);
  assert.equal(sent[0].to, "amrit@example.com");
  const code = sent[0].text.match(/\b(\d{6})\b/)[1];
  // The code is held as a hash, never in the clear.
  const held = await repo.get("accounts", (await repo.all("accounts"))[0].id);
  assert.ok(held.reset.codeHash && !JSON.stringify(held.reset).includes(code));

  // A second code can't be asked for straight away.
  await assert.rejects(() => H.resetStart({ repo, body: { email: "amrit@example.com" }, mailer }), (e) => e.status === 429);

  // Wrong codes are counted, and run out.
  for (let i = 0; i < 5; i++) {
    const r = await run(H.resetConfirm, { repo, body: { email: "amrit@example.com", code: "000000", password: "a brand new password" } });
    assert.equal(r.status, 400, "attempt " + i);
  }
  assert.equal((await run(H.resetConfirm, { repo, body: { email: "amrit@example.com", code, password: "a brand new password" } })).status, 429);

  // Start again, and use it properly.
  const retry = await H.resetStart({ repo, body: { email: "amrit@example.com" }, mailer, now: Date.now() + 120000 });
  const code2 = sent[sent.length - 1].text.match(/\b(\d{6})\b/)[1];
  assert.equal(retry.json.sent, true);
  // Too short a new password is refused before the code is spent.
  assert.equal((await run(H.resetConfirm, { repo, body: { email: "amrit@example.com", code: code2, password: "short" } })).status, 400);

  const done = await H.resetConfirm({ repo, body: { email: "amrit@example.com", code: code2, password: "a brand new password" } });
  assert.equal(done.status, 200);
  // They are signed in on this device...
  const fresh2 = A.readSession(done.cookie.split(";")[0].split("=")[1]);
  assert.equal(fresh2.details, "amrit@example.com");
  assert.equal(await A.sessionIsLive(repo, fresh2), true);
  // ...and signed out everywhere else, because the old password is what that session rested on.
  assert.equal(await A.sessionIsLive(repo, A.readSession(oldToken)), false);

  // The old password is gone, the new one works, and the code cannot be used twice.
  assert.equal((await run(H.signInAccount, { repo, body: { email: "amrit@example.com", password: "the first password" } })).status, 401);
  assert.equal((await H.signInAccount({ repo, body: { email: "amrit@example.com", password: "a brand new password" } })).status, 200);
  assert.equal((await run(H.resetConfirm, { repo, body: { email: "amrit@example.com", code: code2, password: "yet another password" } })).status, 400);

  // An expired code is no good either.
  await H.resetStart({ repo, body: { email: "amrit@example.com" }, mailer, now: Date.now() + 999999 });
  const code3 = sent[sent.length - 1].text.match(/\b(\d{6})\b/)[1];
  const late = await run(H.resetConfirm, { repo, body: { email: "amrit@example.com", code: code3, password: "one more password" }, now: Date.now() + 999999 + 31 * 60 * 1000 });
  assert.equal(late.status, 400);
});

test("changing a password signs the other devices out", async () => {
  process.env.AUTH_SECRET = "test-secret-at-least-16-chars";
  const A = require("../src/lib/accounts");
  const repo = fresh();
  await H.registerAccount({ repo, body: { email: "two@example.com", password: "the first password", name: "Two" } });
  const laptop = A.readSession((await H.signInAccount({ repo, body: { email: "two@example.com", password: "the first password" } })).cookie.split(";")[0].split("=")[1]);
  const phone = A.readSession((await H.signInAccount({ repo, body: { email: "two@example.com", password: "the first password" } })).cookie.split(";")[0].split("=")[1]);
  assert.equal(await A.sessionIsLive(repo, phone), true);

  const res = await H.changePassword({ repo, principal: laptop, body: { current: "the first password", password: "the second password" } });
  assert.equal(await A.sessionIsLive(repo, phone), false);
  assert.equal(await A.sessionIsLive(repo, A.readSession(res.cookie.split(";")[0].split("=")[1])), true);
  // A session for an account that has gone is not live either.
  assert.equal(await A.sessionIsLive(repo, { provider: "password", userId: "pw:nope", sessions: 0 }), false);
  // Microsoft and GitHub sessions are not ours to judge.
  assert.equal(await A.sessionIsLive(repo, { provider: "github", userId: "gh-1" }), true);
});

test("a provider sign-in still wins over a session cookie", () => {
  process.env.AUTH_SECRET = "test-secret-at-least-16-chars";
  const A = require("../src/lib/accounts");
  const token = A.signSession({ id: "acct:1", email: "a@b.c" });
  const header = Buffer.from(JSON.stringify({ userId: "u1", identityProvider: "github", userDetails: "amrit" })).toString("base64");
  const p = getPrincipal({ "x-ms-client-principal": header, cookie: "humain_session=" + token });
  assert.equal(p.userId, "u1");
  assert.equal(p.provider, "github");
});

test("supervision is asked, not told", async () => {
  const repo = fresh();
  const sup = await verifiedProfile(repo, "u-sup", { name: "Supervisor One" });
  const stu = await verifiedProfile(repo, "u-stu", { name: "Student One", visibility: "public" });

  // Adding someone asks them: the entry is saved pending, and shows on neither page.
  await H.putProfile({
    repo, principal: user("u-sup"),
    body: profile({ name: "Supervisor One", handle: "h-u-sup", supervising: [{ researcherId: stu.id, role: "PhD student" }] }),
  });
  const saved = await repo.get("researchers", sup.id);
  assert.equal(saved.supervising[0].status, "pending");
  assert.ok(saved.supervising[0].askedAt);
  const seen = await H.network({ repo, principal: user("u-stu") });
  assert.deepEqual(seen.json.researchers.find((r) => r.id === sup.id).supervising, []);

  // It does show on the student's notifications, which ride on /me because both
  // researchers and participants have a bell and only researchers call network.
  const bell = async (u) => (await H.me({ repo, principal: user(u) })).json.notifications;
  const mine = await bell("u-stu");
  assert.equal(mine.length, 1);
  assert.equal(mine[0].from.name, "Supervisor One");
  assert.equal(mine[0].role, "PhD student");
  // And on nobody else's.
  assert.equal((await bell("u-sup")).length, 0);

  // Only the person named can answer.
  const nosy = await run(H.respondSupervision, { repo, principal: user("u-sup"), params: { id: sup.id }, body: { action: "accept" } });
  assert.equal(nosy.status, 404);

  await H.respondSupervision({ repo, principal: user("u-stu"), params: { id: sup.id }, body: { action: "accept" } });
  const now = await H.network({ repo, principal: user("u-stu") });
  assert.equal(now.json.researchers.find((r) => r.id === sup.id).supervising.length, 1);
  assert.equal((await bell("u-stu")).length, 0);

  // Saving the profile again can't turn the answer back into a request, or forge one.
  await H.putProfile({
    repo, principal: user("u-sup"),
    body: profile({ name: "Supervisor One", handle: "h-u-sup", supervising: [{ researcherId: stu.id, role: "Postdoc", status: "accepted" }] }),
  });
  const again = await repo.get("researchers", sup.id);
  assert.equal(again.supervising[0].status, "accepted");
  assert.equal(again.supervising[0].role, "Postdoc");

  // Declining takes it off both pages and leaves nothing waiting.
  await H.respondSupervision({ repo, principal: user("u-stu"), params: { id: sup.id }, body: { action: "decline" } });
  const after = await H.network({ repo, principal: user("u-stu") });
  assert.deepEqual(after.json.researchers.find((r) => r.id === sup.id).supervising, []);
  assert.equal((await bell("u-stu")).length, 0);
  // A declined entry is not quietly asked again on the next save.
  await H.putProfile({
    repo, principal: user("u-sup"),
    body: profile({ name: "Supervisor One", handle: "h-u-sup", supervising: [{ researcherId: stu.id, role: "PhD student" }] }),
  });
  assert.equal((await repo.get("researchers", sup.id)).supervising[0].status, "declined");
});

test("a paper has to list the person adding it, and the web and API copies agree", () => {
  const vm = require("node:vm");
  const src = fs
    .readFileSync(path.join(__dirname, "../../web/src/lib/authors.js"), "utf8")
    .replace(/export (const|function)/g, "$1");
  const ctx = {};
  vm.runInNewContext(src + ";__out = { listsAuthor, sameAuthor, writingNames };", ctx);
  const api = require("../src/lib/authors");

  const cases = [
    // The ordinary case, both ways round.
    [["Dr Rhea Mehta"], ["Mehta, R.", "Okafor, C."], true],
    [["Mehta, R."], ["Rhea Mehta"], true],
    // Same surname, different person.
    [["Rhea Mehta"], ["Mehta, S."], false],
    [["Rhea Mehta"], ["Okafor, C."], false],
    // The ways names really vary.
    [["Sofia Peña-López"], ["Pena Lopez, S."], true],
    [["Jan van der Berg"], ["van der Berg, J."], true],
    [["Amara Nwosu"], ["Nwosu"], true],
    [["Chen Wei"], ["Wei, C. H."], true],
    // A name they published under before changing it.
    [["Rhea Mehta", "Rhea Patel"], ["Patel, R.", "Okafor, C."], true],
    [["Rhea Mehta"], ["Patel, R."], false],
    // Nothing to go on either side.
    [["Rhea Mehta"], [], false],
    [[""], ["Mehta, R."], false],
  ];
  for (const [names, authors, want] of cases) {
    assert.equal(api.listsAuthor(names, authors), want, `${names.join("/")} in ${authors.join("; ")}`);
    assert.equal(ctx.__out.listsAuthor(names, authors), want, `web copy: ${names.join("/")}`);
  }
  assert.deepEqual(api.writingNames({ name: " Rhea Mehta ", alsoKnownAs: ["Rhea Patel", ""] }), ["Rhea Mehta", "Rhea Patel"]);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.__out.writingNames({ name: "Rhea Mehta" }))), ["Rhea Mehta"]);
});

test("looking a DOI up refuses a paper the researcher did not write", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u-aut", { name: "Amara Nwosu" });
  const theirs = async (doi) => ({ doi, title: "Someone else's paper", authorNames: ["Okafor, C.", "Lindqvist, E."] });
  const res = await run(H.resolveDoi, { repo, principal: user("u-aut"), query: "10.1000/other", crossref: theirs });
  assert.equal(res.status, 400);
  assert.match(res.json.error, /doesn't list Amara Nwosu among its authors/);
  assert.match(res.json.error, /Okafor, C\.; Lindqvist, E\./);

  // Her own work still comes back, under the name on the profile.
  const hers = async (doi) => ({ doi, title: "Hers", authorNames: ["Nwosu, A.", "Park, J."] });
  const ok = await H.resolveDoi({ repo, principal: user("u-aut"), query: "10.1000/mine", crossref: hers });
  assert.equal(ok.json.title, "Hers");

  // And so does work published under a name she has said is also hers.
  await H.putProfile({
    repo, principal: user("u-aut"),
    body: profile({ name: "Amara Nwosu", handle: "h-u-aut", alsoKnownAs: ["Amara Okonkwo"] }),
  });
  const before = async (doi) => ({ doi, title: "Earlier", authorNames: ["Okonkwo, A."] });
  const ok2 = await H.resolveDoi({ repo, principal: user("u-aut"), query: "10.1000/early", crossref: before });
  assert.equal(ok2.json.title, "Earlier");

  // Someone with no profile yet has no name to check against, so the form does it instead.
  const none = await H.resolveDoi({ repo, principal: user("u-nobody"), query: "10.1000/other", crossref: theirs });
  assert.equal(none.json.title, "Someone else's paper");
});

test("author names turn into Harvard format", () => {
  const { harvardAuthors } = require("../src/lib/harvard");
  assert.equal(harvardAuthors(["Jane Ann Smith"]), "Smith, J.A.");
  assert.equal(harvardAuthors(["Jane Smith", "Jean-Luc Picard"]), "Smith, J. and Picard, J.-L.");
  assert.equal(harvardAuthors(["Jane Smith", "Bo Li", "Ana Ruiz"]), "Smith, J., Li, B. and Ruiz, A.");
  assert.equal(harvardAuthors(["van der Berg, Jan"]), "van der Berg, J.");
  assert.equal(harvardAuthors(["Plato"]), "Plato");
});

test("publications store the author names and the Harvard string; at least one author is needed", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  const base = { name: "Lab", institution: "HumAIn", country: "United Kingdom", field: "Computer science", email: "lab@example.com", summary: "s", about: "a" };
  const pub = { title: "Paper", venue: "Journal", year: 2024 };
  assert.equal((await run(H.createGroup, { repo, principal: user("u1"), body: { ...base, publications: [{ ...pub, authorNames: [] }] } })).status, 400);
  const g = await run(H.createGroup, { repo, principal: user("u1"), body: { ...base, publications: [{ ...pub, authorNames: ["Jane Ann Smith", "Bo Li"] }] } });
  assert.equal(g.json.publications[0].authors, "Smith, J.A. and Li, B.");
  assert.deepEqual(g.json.publications[0].authorNames, ["Jane Ann Smith", "Bo Li"]);
});

test("participants set up a profile once, and every application uses it", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  const s = await H.createStudy({ repo, principal: user("u1"), body: { title: "Survey", description: "15 min", criteria: "18+", closesAt: soon(10), ...TL() } });
  assert.equal((await run(H.apply, { repo, principal: user("p1"), body: applyBody(s.json.id) })).status, 412);
  const created = await participant(repo, "p1", { name: "Tunde Bakare", email: "tunde@example.com", age: 29, country: "Nigeria" });
  assert.equal(created.status, 201);
  assert.equal((await H.me({ repo, principal: user("p1") })).json.participant.name, "Tunde Bakare");
  const first = await run(H.apply, { repo, principal: user("p1"), body: applyBody(s.json.id, { name: "ignored", notes: "Free at weekends" }) });
  assert.equal(first.status, 201);
  assert.equal(first.json.name, "Tunde Bakare");
  assert.equal(first.json.age, "29");
  // Changing the profile doesn't rewrite past applications
  await participant(repo, "p1", { name: "Tunde B.", email: "tunde@example.com", age: 30, country: "Ghana" });
  const mine = (await H.myApplications({ repo, principal: user("p1") })).json;
  assert.equal(mine[0].name, "Tunde Bakare");
  assert.equal(mine[0].status, "active");
  assert.equal(mine[0].rating, undefined);
});

test("participants can withdraw up to the day before the deadline, and it is recorded", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  await participant(repo, "p1");
  await participant(repo, "p2");
  const closes = soon(5);
  const s = await H.createStudy({ repo, principal: user("u1"), body: { title: "Survey", description: "15 min", criteria: "18+", closesAt: closes, ...TL() } });
  const a = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(s.json.id) })).json;
  assert.equal((await run(H.withdrawApplication, { repo, principal: user("p2"), params: { id: a.id } })).status, 404);
  const dayBefore = Date.parse(closes + "T09:00:00Z") - 86400000;
  assert.equal((await run(H.withdrawApplication, { repo, principal: user("p1"), params: { id: a.id }, now: dayBefore })).status, 200);
  assert.equal((await run(H.withdrawApplication, { repo, principal: user("p1"), params: { id: a.id }, now: dayBefore })).status, 409);
  const rows = (await run(H.studyApplicants, { repo, principal: user("u1"), params: { id: s.json.id } })).json;
  assert.equal(rows[0].status, "withdrawn");
  assert.equal((await H.myApplications({ repo, principal: user("p1") })).json[0].status, "withdrawn");
  // Too late on the deadline day itself
  const b = (await run(H.apply, { repo, principal: user("p2"), body: applyBody(s.json.id) })).json;
  assert.equal((await run(H.withdrawApplication, { repo, principal: user("p2"), params: { id: b.id }, now: Date.parse(closes + "T09:00:00Z") })).status, 410);
});

test("researchers move applicants through the stages, or withdraw them at eligibility", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  await participant(repo, "p1");
  await participant(repo, "p2");
  const s = await H.createStudy({ repo, principal: user("u1"), body: { title: "Survey", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL() } });
  const a = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(s.json.id) })).json;
  const b = (await run(H.apply, { repo, principal: user("p2"), body: applyBody(s.json.id) })).json;
  // Only the study's researcher can move applicants
  await withCard(repo, "u1");
  assert.equal((await run(H.advanceApplication, { repo, principal: user("p1"), params: { id: a.id } , bill: BILL })).status, 403);
  // Approve moves one stage at a time
  assert.equal((await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id } , bill: BILL })).json.stage, 1);
  assert.equal((await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id } , bill: BILL })).json.stage, 2);
  assert.equal((await H.myApplications({ repo, principal: user("p1") })).json[0].stage, 2);
  // Rejecting at eligibility withdraws, and a withdrawn participant can't move on
  assert.equal((await run(H.rejectApplication, { repo, principal: user("u1"), params: { id: b.id } })).status, 200);
  const rows = (await run(H.studyApplicants, { repo, principal: user("u1"), params: { id: s.json.id } })).json;
  assert.equal(rows.find((r) => r.id === b.id).withdrawReason, "eligibility");
  assert.equal((await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: b.id } , bill: BILL })).status, 409);
  // Once in the experiment, eligibility can't be rejected any more
  assert.equal((await run(H.rejectApplication, { repo, principal: user("u1"), params: { id: a.id } })).status, 409);
});

test("roadmap votes need an account, count once, and can be changed or taken back", async () => {
  const repo = fresh();
  const vote = (body, principal) => run(H.roadmapVote, { repo, principal, params: { id: "payments" }, body });
  // Without signing in there is no vote to cast
  const anon = await vote({ vote: "up" });
  assert.equal(anon.status, 401);
  assert.match(anon.json.error, /sign in/i);
  // A signed-in person votes once
  assert.deepEqual((await vote({ vote: "up" }, user("u1"))).json, { id: "payments", up: 1, down: 0, mine: "up" });
  // Voting again changes their mind rather than stacking
  assert.deepEqual((await vote({ vote: "down" }, user("u1"))).json, { id: "payments", up: 0, down: 1, mine: "down" });
  // The same arrow twice takes the vote back
  assert.deepEqual((await vote({ vote: "down" }, user("u1"))).json, { id: "payments", up: 0, down: 0, mine: null });
  // Other accounts each count once more
  await vote({ vote: "up" }, user("u1"));
  await vote({ vote: "up" }, user("u2"));
  assert.equal((await vote({ vote: "up" }, user("u3"))).json.up, 3);
  // Only listed items can be voted on
  assert.equal((await run(H.roadmapVote, { repo, principal: user("u1"), params: { id: "nonsense" }, body: { vote: "up" } })).status, 400);
  // Anyone may read the counts; only a signed-in reader is told which way they voted
  const open = (await H.roadmap({ repo })).json;
  assert.equal(open.available, true);
  assert.equal(open.items.length, 3);
  assert.deepEqual(open.items.find((i) => i.id === "payments"), { id: "payments", up: 3, down: 0, mine: null });
  assert.equal((await H.roadmap({ repo, principal: user("u2") })).json.items.find((i) => i.id === "payments").mine, "up");
  // Without the container the page is told so, rather than shown zeroes as fact
  const broken = { ...repo, all: async () => { throw new Error("no container"); } };
  assert.deepEqual((await H.roadmap({ repo: broken })).json, { items: [], available: false });
});

test("the status endpoint records its own checks and reports the window", async () => {
  const repo = fresh();
  const t0 = Date.parse("2026-11-07T10:00:00Z");
  const first = await H.statusData({ repo, now: t0 });
  assert.equal(first.json.window, 90);
  assert.equal(first.json.database, true);
  assert.deepEqual(first.json.days, [{ day: "2026-11-07", checks: 1, fails: 0 }]);
  // Writes are throttled, so a burst of page loads does not become a burst of writes
  await H.statusData({ repo, now: t0 + 1000 });
  assert.equal((await H.statusData({ repo, now: t0 + 2000 })).json.days[0].checks, 1);
  // A minute later it records again, on the same day
  assert.equal((await H.statusData({ repo, now: t0 + 61000 })).json.days[0].checks, 2);
  // Days outside the window are left out
  await H.statusData({ repo, now: t0 + 200 * 86400000 });
  const later = await H.statusData({ repo, now: t0 + 200 * 86400000 + 61000 });
  assert.ok(!later.json.days.some((d) => d.day === "2026-11-07"));
  // A database that cannot be reached is reported, not glossed over
  const broken = { ...repo, get: async () => { throw new Error("down"); }, all: async () => { throw new Error("down"); } };
  const out = await H.statusData({ repo: broken, now: t0 + 400 * 86400000 });
  assert.equal(out.json.database, false);
  assert.deepEqual(out.json.days, []);
});

test("participants see their own record, but not what researchers wrote about them", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  await participant(repo, "p1");
  const closes = soon(3);
  const st = await H.createStudy({ repo, principal: user("u1"), body: { title: "Survey", description: "15 min", criteria: "18+", closesAt: closes, ...TL() } });
  const app = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(st.json.id) })).json;

  const before = (await H.me({ repo, principal: user("p1") })).json.stats;
  assert.deepEqual(before, { applied: 1, active: 1, withdrawn: 0, completed: 0, rating: { count: 0, average: null } });

  const afterClose = Date.parse(closes + "T12:00:00Z") + 86400000;
  assert.equal((await run(H.rateApplication, { repo, principal: user("u1"), params: { id: app.id }, body: { stars: 4, comment: "Great." }, now: afterClose })).status, 200);
  const after = (await H.me({ repo, principal: user("p1") })).json;
  assert.deepEqual(after.stats.rating, { count: 1, average: 4 });
  // The star average comes back, the researcher's comment never does
  assert.ok(!JSON.stringify(after).includes("Great."));
  // A researcher's own view carries no participant stats
  assert.equal((await H.me({ repo, principal: user("u1") })).json.stats, null);
});

test("researchers rate participants once a study has closed; other researchers see only the score", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  await verifiedProfile(repo, "u2");
  await participant(repo, "p1");
  const closes = soon(3);
  const mine = await H.createStudy({ repo, principal: user("u1"), body: { title: "Survey", description: "15 min", criteria: "18+", closesAt: closes, ...TL() } });
  const app = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(mine.json.id) })).json;
  const rate = (principal, body, now) => run(H.rateApplication, { repo, principal, params: { id: app.id }, body, now });
  const afterClose = Date.parse(closes + "T12:00:00Z") + 86400000;
  assert.equal((await rate(user("u1"), { stars: 5 })).status, 400); // still open
  assert.equal((await rate(user("u2"), { stars: 5 }, afterClose)).status, 403);
  assert.equal((await rate(user("u1"), { stars: 6 }, afterClose)).status, 400);
  assert.equal((await rate(user("u1"), { stars: 4, attended: true, comment: "Great." }, afterClose)).status, 200);
  const rows = (await run(H.studyApplicants, { repo, principal: user("u1"), params: { id: mine.json.id } })).json;
  assert.equal(rows[0].rating.stars, 4);
  assert.equal(rows[0].rating.comment, "Great.");
  // Another researcher sees the participant's score and count, never the comment
  const other = await H.createStudy({ repo, principal: user("u2"), body: { title: "Other", description: "d", criteria: "c", closesAt: soon(20), ...TL() } });
  await run(H.apply, { repo, principal: user("p1"), body: applyBody(other.json.id) });
  const theirs = (await run(H.studyApplicants, { repo, principal: user("u2"), params: { id: other.json.id } })).json;
  assert.deepEqual(theirs[0].ratingSummary, { count: 1, average: 4 });
  assert.equal(theirs[0].rating, null);
  assert.ok(!JSON.stringify(theirs).includes("Great."));
  // Participants never see ratings
  assert.ok((await H.myApplications({ repo, principal: user("p1") })).json.every((x) => !("rating" in x)));
});

test("view-only: an unverified researcher can't create or edit groups", async () => {
  const repo = fresh();
  await H.putProfile({ repo, principal: user("u1"), body: profile() });
  const base = { name: "Lab", institution: "HumAIn", country: "United Kingdom", field: "Computer science", email: "lab@example.com", summary: "s", about: "a" };
  assert.equal((await run(H.createGroup, { repo, principal: user("u1"), body: base })).status, 403);
  await verifiedProfile(repo, "u2");
  const g = await run(H.createGroup, { repo, principal: user("u2"), body: base });
  assert.equal(g.status, 201);
  await repo.upsert("researchers", { ...(await repo.get("researchers", (await H.me({ repo, principal: user("u2") })).json.researcher.id)), verified: undefined });
  assert.equal((await run(H.updateGroup, { repo, principal: user("u2"), params: { id: g.json.id }, body: base })).status, 403);
});

test("participants must confirm their email before applying, and a changed address needs confirming again", async () => {
  const repo = fresh(); const sent = [];
  const mailer = { send: async (m) => sent.push(m) };
  await verifiedProfile(repo, "u1");
  const s = await H.createStudy({ repo, principal: user("u1"), body: { title: "Survey", description: "15 min", criteria: "18+", closesAt: soon(10), ...TL() } });
  await H.putParticipant({ repo, principal: user("p1"), body: { name: "Pat", email: "pat@example.com", age: 30, country: "Kenya" } });
  assert.equal((await run(H.apply, { repo, principal: user("p1"), body: applyBody(s.json.id) })).status, 403);
  assert.equal((await run(H.participantEmailStart, { repo, principal: user("p1"), mailer, now: 1000 })).status, 200);
  assert.equal((await run(H.participantEmailConfirm, { repo, principal: user("p1"), body: { code: "000000" }, now: 2000 })).status, 400);
  const code = sent[0].text.match(/\d{6}/)[0];
  assert.equal((await run(H.participantEmailConfirm, { repo, principal: user("p1"), body: { code }, now: 3000 })).status, 200);
  assert.equal((await run(H.apply, { repo, principal: user("p1"), body: applyBody(s.json.id) })).status, 403); // ID check still needed
  await H.identityEvent({ repo, event: { type: "identity.verification_session.verified", data: { object: { id: "vs_p", metadata: { userId: "p1", role: "participant" } } } } });
  assert.equal((await run(H.apply, { repo, principal: user("p1"), body: applyBody(s.json.id) })).status, 201);
  // Changing the address unconfirms it
  await H.putParticipant({ repo, principal: user("p1"), body: { name: "Pat", email: "new@example.com", age: 30, country: "Kenya" } });
  assert.equal((await H.me({ repo, principal: user("p1") })).json.participant.emailVerified, undefined);
  const other = await H.createStudy({ repo, principal: user("u1"), body: { title: "Second", description: "d", criteria: "c", closesAt: soon(12), ...TL() } });
  assert.equal((await run(H.apply, { repo, principal: user("p1"), body: applyBody(other.json.id) })).status, 403);
});

test("deleting a participant takes everything of theirs with it, votes included", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  await participant(repo, "p1");
  const s = await H.createStudy({ repo, principal: user("u1"), body: { title: "Survey", description: "15 min", criteria: "18+", closesAt: soon(10), ...TL() } });
  await run(H.apply, { repo, principal: user("p1"), body: applyBody(s.json.id) });
  await H.roadmapVote({ repo, principal: user("p1"), params: { id: "payments" }, body: { vote: "up" } });
  await H.roadmapVote({ repo, principal: user("p2"), params: { id: "payments" }, body: { vote: "up" } });

  assert.equal((await H.deleteParticipant({ repo, principal: user("p1") })).json.deleted, true);
  assert.equal((await H.me({ repo, principal: user("p1") })).json.participant, null);
  assert.equal((await H.myApplications({ repo, principal: user("p1") })).json.length, 0);
  // A vote is keyed to the account, so it would otherwise outlive the account itself.
  const payments = async (who) => (await H.roadmap({ repo, principal: user(who) })).json.items.find((x) => x.id === "payments");
  assert.equal((await payments("p1")).mine, null);
  assert.equal((await payments("p1")).up, 1);
  // Everyone else's votes are untouched.
  assert.equal((await payments("p2")).mine, "up");
});

test("a deleted profile stops scoring: its endorsements and supervision entries go too", async () => {
  const repo = fresh();
  const gone = await verifiedProfile(repo, "leaver", { handle: "leaver" });
  const stays = await verifiedProfile(repo, "stays", { handle: "stays" });
  const year = new Date().getFullYear();

  await H.endorseResearcher({ repo, principal: user("leaver"), params: { id: stays.id }, body: { year } });
  await H.roadmapVote({ repo, principal: user("leaver"), params: { id: "payments" }, body: { vote: "up" } });
  // Someone else lists the leaver as a student of theirs.
  await repo.upsert("researchers", { ...(await repo.get("researchers", stays.id)), supervising: [{ researcherId: gone.id, role: "PhD student" }] });
  assert.equal(Object.keys((await repo.get("researchers", stays.id)).endorsements[String(year)]).length, 1);

  assert.equal((await H.deleteResearcherProfile({ repo, principal: user("leaver") })).json.deleted, true);

  const after = await repo.get("researchers", stays.id);
  // The endorsement went with the account that cast it, so it can't keep paying points
  // to someone nobody can trace, and deleting and re-registering can't stack them.
  assert.deepEqual(after.endorsements[String(year)], {});
  assert.deepEqual(after.supervising, []);
  // Deleting the profile ends the session, so the account's votes go with it.
  const payments = async (who) => (await H.roadmap({ repo, principal: user(who) })).json.items.find((x) => x.id === "payments");
  assert.equal((await payments("leaver")).mine, null);
});

test("a group names a second lead, who takes it on if the lead leaves", async () => {
  const repo = fresh();
  const lead = await verifiedProfile(repo, "lead1", { handle: "lead1" });
  const second = await verifiedProfile(repo, "second1", { handle: "second1" });
  const base = { name: "Lab", institution: "HumAIn", country: "United Kingdom", field: "Computer science", email: "lab@example.com", summary: "s", about: "a" };

  // The second lead has to be in the group, and can't be the lead.
  const notMember = await run(H.createGroup, { repo, principal: user("lead1"), body: { ...base, deputyId: second.id } });
  assert.equal(notMember.status, 400);
  assert.match(notMember.json.error, /member of the group/i);
  const self = await run(H.createGroup, { repo, principal: user("lead1"), body: { ...base, deputyId: lead.id, members: [{ researcherId: lead.id, role: "Group lead" }] } });
  assert.equal(self.status, 400);

  const g = await run(H.createGroup, { repo, principal: user("lead1"), body: { ...base, deputyId: second.id, members: [{ researcherId: second.id, role: "Member" }] } });
  assert.equal(g.status, 201);
  // Naming someone second lead gives them edit rights: they'd be no use without them.
  assert.equal(g.json.members.find((m) => m.researcherId === second.id).canEdit, true);

  // Anyone else with edit access can save the page, but can't change who stands second.
  const third = await verifiedProfile(repo, "third1", { handle: "third1" });
  await repo.upsert("groups", { ...(await repo.get("groups", g.json.id)), members: [...g.json.members, { researcherId: third.id, role: "Member", canEdit: true }] });
  const meddle = await run(H.updateGroup, { repo, principal: user("third1"), params: { id: g.json.id },
    body: { ...base, deputyId: third.id, members: [{ researcherId: second.id, role: "Member" }, { researcherId: third.id, role: "Member", canEdit: true }] } });
  assert.equal(meddle.json.deputyId, second.id);

  // The lead leaves: the group goes with the second lead rather than blocking them.
  assert.equal((await H.deleteResearcherProfile({ repo, principal: user("lead1") })).json.deleted, true);
  const after = await repo.get("groups", g.json.id);
  assert.equal(after.ownerId, second.id);
  assert.equal(after.deputyId, null);
  assert.ok(!after.members.some((m) => m.researcherId === lead.id));
  assert.equal(after.members.find((m) => m.researcherId === second.id).role, "Group lead");
});

test("without a second lead, the group still has to be dealt with first", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "solo1", { handle: "solo1" });
  const g = await run(H.createGroup, { repo, principal: user("solo1"),
    body: { name: "Solo Lab", institution: "HumAIn", country: "United Kingdom", field: "Computer science", email: "s@example.com", summary: "s", about: "a" } });
  const refused = await run(H.deleteResearcherProfile, { repo, principal: user("solo1") });
  assert.equal(refused.status, 409);
  assert.match(refused.json.error, /second lead/i);
  assert.match(refused.json.error, /Solo Lab/);
  // Refused before anything was written, so the profile and the group are both intact.
  assert.ok(await repo.get("groups", g.json.id));
  assert.ok((await H.me({ repo, principal: user("solo1") })).json.researcher);
});

test("researchers can delete their profile once their groups are gone; their studies go with it", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  const s = await H.createStudy({ repo, principal: user("u1"), body: { title: "Survey", description: "15 min", criteria: "18+", closesAt: soon(10), ...TL() } });
  await participant(repo, "p1");
  await run(H.apply, { repo, principal: user("p1"), body: applyBody(s.json.id) });
  const g = await run(H.createGroup, { repo, principal: user("u1"), body: { name: "Lab", institution: "HumAIn", country: "United Kingdom", field: "Computer science", email: "lab@example.com", summary: "s", about: "a" } });
  assert.equal((await run(H.deleteResearcherProfile, { repo, principal: user("u1") })).status, 409);
  await H.deleteGroup({ repo, principal: user("u1"), params: { id: g.json.id } });
  assert.equal((await H.deleteResearcherProfile({ repo, principal: user("u1") })).json.deleted, true);
  assert.equal((await H.me({ repo, principal: user("u1") })).json.researcher, null);
  assert.ok(!(await H.publicData({ repo })).json.studies.some((x) => x.id === s.json.id));
});


const stripeEvent = (type, userId, role) => ({ type, data: { object: { id: "vs_" + userId, metadata: { userId, role } } } });
const signed = (body, secret, t = Math.floor(Date.now() / 1000)) => ({ header: `t=${t},v1=${crypto.createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`, body });

test("researchers need an ID check as well as institution email before posting or changing studies and groups", async () => {
  const repo = fresh();
  await H.putProfile({ repo, principal: user("u2"), body: profile({ handle: "user-two" }) });
  const r = await repo.where("researchers", "userId", "u2");
  await repo.upsert("researchers", { ...r[0], verified: { method: "institution-email", domain: "uni.ac.uk", at: "2026-09-01" } });
  const study = { title: "Survey", description: "15 min", criteria: "18+", closesAt: soon(10), ...TL() };
  assert.equal((await run(H.createStudy, { repo, principal: user("u2"), body: study })).status, 403);
  await repo.upsert("researchers", { ...(await repo.where("researchers", "userId", "u2"))[0], idVerified: { at: "2026-09-02" } });
  assert.equal((await run(H.createStudy, { repo, principal: user("u2"), body: study })).status, 201);
});

test("ID check: start returns Stripe's link and records it; the verified webhook completes it", async () => {
  const repo = fresh(); const calls = [];
  await H.putParticipant({ repo, principal: user("p2"), body: { name: "Lee", email: "lee@example.com", age: 25, country: "Kenya" } });
  const idcheck = async (args) => { calls.push(args); return { id: "vs_1", url: "https://stripe.example/verify" }; };
  const env = { STRIPE_SECRET_KEY: "sk_test", SITE_URL: "https://site.example" };
  const start = await run(H.idStart, { repo, principal: user("p2"), body: { returnUrl: "https://site.example/#/participant" }, idcheck, env });
  assert.equal(start.status, 200);
  assert.equal(start.json.url, "https://stripe.example/verify");
  assert.equal(calls[0].role, "participant");
  assert.equal(calls[0].returnUrl, "https://site.example/#/participant");
  await H.identityEvent({ repo, event: stripeEvent("identity.verification_session.verified", "p2", "participant") });
  const me = await H.me({ repo, principal: user("p2") });
  assert.ok(me.json.participant.idVerified);
  assert.equal((await run(H.idStart, { repo, principal: user("p2"), body: {}, idcheck, env })).json.verified, true);
});

test("ID check without Stripe: only the local preview skips it; a live site refuses", async () => {
  const repo = fresh();
  await H.putParticipant({ repo, principal: user("p3"), body: { name: "Kim", email: "kim@example.com", age: 25, country: "Kenya" } });
  assert.equal((await run(H.idStart, { repo, principal: user("p3"), env: {} })).status, 503);
  const preview = await run(H.idStart, { repo, principal: user("p3"), env: { DEV_SHOW_CODES: "1" } });
  assert.equal(preview.json.preview, true);
  assert.ok((await H.me({ repo, principal: user("p3") })).json.participant.idVerified);
});

test("webhook signatures: a correctly signed event is accepted, altered or stale ones are refused", () => {
  const body = JSON.stringify(stripeEvent("identity.verification_session.verified", "p9", "participant"));
  const good = signed(body, "whsec_1");
  assert.equal(verifyWebhook(good.body, good.header, "whsec_1").type, "identity.verification_session.verified");
  assert.equal(verifyWebhook(body + " ", good.header, "whsec_1"), null);
  assert.equal(verifyWebhook(good.body, good.header, "other"), null);
  const old = signed(body, "whsec_1", Math.floor(Date.now() / 1000) - 3600);
  assert.equal(verifyWebhook(old.body, old.header, "whsec_1"), null);
  assert.equal(verifyWebhook(good.body, undefined, "whsec_1"), null);
});

test("content screening: severe text is refused with a reason, mild text is posted and marked for review", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u4");
  const r = await repo.where("researchers", "userId", "u4");
  await repo.upsert("researchers", { ...r[0], idVerified: { at: "2026-09-02" } });
  const screen = async (text) => text.includes("BANNED") ? [{ category: "Hate", severity: 6 }] : text.includes("rough") ? [{ category: "Violence", severity: 2 }] : [];
  const base = { description: "15 min", criteria: "18+", closesAt: soon(10), ...TL() };
  const blocked = await run(H.createStudy, { repo, principal: user("u4"), body: { ...base, title: "BANNED title" }, screen });
  assert.equal(blocked.status, 422);
  assert.match(blocked.json.error, /Study title contains hateful content/);
  const flagged = await run(H.createStudy, { repo, principal: user("u4"), body: { ...base, title: "A rough survey" }, screen });
  assert.equal(flagged.status, 201);
  assert.deepEqual(flagged.json.review.categories, ["Violence"]);
  const clean = await run(H.createStudy, { repo, principal: user("u4"), body: { ...base, title: "Fine survey" }, screen });
  assert.equal(clean.json.review, undefined);
  assert.deepEqual(CATEGORIES, ["Hate", "SelfHarm", "Sexual", "Violence"]);
});

test("public groups: only the owner or a lead can publish a group, and visitors see it without members", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "own1");
  const owner = (await repo.where("researchers", "userId", "own1"))[0];
  await repo.upsert("researchers", { ...owner, idVerified: { at: "2026-09-02" } });
  const g = await H.createGroup({ repo, principal: user("own1"), body: profile2() });
  assert.equal(g.json.visibility, "private");
  const pub = await run(H.updateGroup, { repo, principal: user("own1"), params: { id: g.json.id }, body: { ...profile2(), visibility: "public" } });
  assert.equal(pub.json.visibility, "public");
  const visitor = await H.publicData({ repo });
  const seen = visitor.json.groups.find((x) => x.id === g.json.id);
  assert.ok(seen && !("members" in seen) && seen.memberCount >= 1);
  // A member without the lead role cannot change visibility
  await verifiedProfile(repo, "mem1");
  const member = (await repo.where("researchers", "userId", "mem1"))[0];
  await repo.upsert("researchers", { ...member, idVerified: { at: "2026-09-02" } });
  const stored = await repo.get("groups", g.json.id);
  await repo.upsert("groups", { ...stored, visibility: "public", members: [...stored.members, { researcherId: member.id, role: "Member", canEdit: true }] });
  const attempt = await H.updateGroup({ repo, principal: user("mem1"), params: { id: g.json.id }, body: { ...profile2(), visibility: "private" } });
  assert.equal(attempt.json.visibility, "public");
});

function profile2() {
  return { name: "Lab", institution: "HumAIn", country: "United Kingdom", field: "Computer science", email: "lab@example.com", summary: "A lab", about: "We study things.", publications: [] };
}

/* ---------- researcher identifiers, profile detail, endorsements and ranking ---------- */

test("every researcher gets a permanent HLR identifier, kept across edits", async () => {
  const repo = fresh();
  const { isResearcherId, isGroupId } = require("../src/lib/ids");
  const a = await H.putProfile({ repo, principal: user("u-hlr"), body: profile({ handle: "hlr-one" }) });
  assert.match(a.json.publicId, /^HLR-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{2}$/);
  assert.ok(isResearcherId(a.json.publicId));
  // An HLR is not an HLG and vice versa, so the two can never be confused.
  assert.equal(isGroupId(a.json.publicId), false);
  const b = await H.putProfile({ repo, principal: user("u-hlr"), body: profile({ handle: "hlr-one", name: "Renamed Person" }) });
  assert.equal(b.json.publicId, a.json.publicId, "the identifier survives a rename");
  // A mistyped character is rejected rather than pointing at someone else.
  const bad = a.json.publicId.slice(0, -1) + (a.json.publicId.endsWith("A") ? "B" : "A");
  assert.equal(isResearcherId(bad), false);
});

test("the schedule takes talks and conferences, in date order, and checks the dates", async () => {
  const repo = fresh();
  const ev = (over = {}) => ({ title: "Keynote", type: "Talk", date: "2027-03-04", ...over });
  const save = (schedule) => run(H.putProfile, { repo, principal: user("u1"), body: profile({ schedule }) });

  assert.equal((await save([ev({ date: "" })])).status, 400);
  assert.equal((await save([ev({ type: "Rave" })])).status, 400);
  assert.equal((await save([ev({ date: "04/03/2027" })])).status, 400);
  const backwards = await save([ev({ date: "2027-03-04", endDate: "2027-03-01" })]);
  assert.equal(backwards.status, 400);
  assert.match(backwards.json.error, /ends before it starts/i);
  assert.equal((await save([ev({ url: "notalink.com" })])).status, 400);

  const ok2 = await save([
    ev({ title: "CHI 2027", type: "Conference", date: "2027-05-10", endDate: "2027-05-14", place: "Berlin", url: "https://chi2027.acm.org" }),
    ev({ title: "Lab seminar", type: "Seminar", date: "2026-12-01" }),
  ]);
  assert.equal(ok2.status, 201);
  // Kept in date order, whatever order they arrived in.
  assert.deepEqual(ok2.json.schedule.map((x) => x.date), ["2026-12-01", "2027-05-10"]);
  assert.equal(ok2.json.schedule[1].place, "Berlin");
  assert.equal(ok2.json.schedule[1].type, "Conference");
});

test("the fuller profile is validated and saved", async () => {
  const repo = fresh();
  const other = await verifiedProfile(repo, "u-sup-target");
  const r = await H.putProfile({
    repo, principal: user("u-detail"), crossref,
    body: profile({
      handle: "detailed",
      interests: [["Attention"], [" Human–computer interaction ", "Technostress"], [""], "Memory"],
      publications: [{ doi: "10.1145/3313831.3376234" }],
      highlights: [{ title: "Best paper", year: 2025, detail: "For the study." }],
      academicRoles: [{ title: "Lecturer", org: "HumAIn", from: 2020 }],
      researchRoles: [{ title: "Associate Editor", org: "Nature", from: 2024 }],
      memberships: [{ body: "BPS", grade: "Fellow", since: 2019 }],
      supervising: [{ researcherId: other.id, role: "PhD student" }],
    }),
  });
  assert.equal(r.status, 201);
  // An interest is a path; blanks drop out, steps are trimmed, and a plain string from
  // an older profile reads as a one-step path.
  assert.deepEqual(r.json.interests, [["Attention"], ["Human–computer interaction", "Technostress"], ["Memory"]]);
  assert.equal(r.json.publications[0].authors, "Nwosu, A., Park, J.", "the authors come from Crossref");
  assert.equal(r.json.publications[0].year, 2024);
  assert.equal(r.json.researchRoles[0].title, "Associate Editor");
  assert.equal(r.json.supervising[0].researcherId, other.id);
  assert.equal(r.json.academicRoles[0].to, null, "an open-ended role has no end year");
});

test("a profile can't list a publication Crossref doesn't have, or supervise a stranger", async () => {
  const repo = fresh();
  const unknown = await run(H.putProfile, { repo, principal: user("u-bad1"), crossref, body: profile({ handle: "bad-one", publications: [{ doi: "10.9999/nope" }] }) });
  assert.equal(unknown.status, 400);
  const stranger = await run(H.putProfile, { repo, principal: user("u-bad2"), body: profile({ handle: "bad-two", supervising: [{ researcherId: "nobody" }] }) });
  assert.equal(stranger.status, 400);
});

test("endorsing is for verified researchers, once a year, and never yourself", async () => {
  const repo = fresh();
  const year = new Date().getFullYear();
  const target = await verifiedProfile(repo, "u-target");
  const voter = await verifiedProfile(repo, "u-voter");

  assert.equal((await run(H.endorseResearcher, { repo, principal: null, params: { id: target.id }, body: { year } })).status, 401);
  // A researcher who hasn't verified their institution email can't endorse.
  await H.putProfile({ repo, principal: user("u-unver"), body: profile({ handle: "unverified" }) });
  assert.equal((await run(H.endorseResearcher, { repo, principal: user("u-unver"), params: { id: target.id }, body: { year } })).status, 403);
  assert.equal((await run(H.endorseResearcher, { repo, principal: user("u-voter"), params: { id: voter.id }, body: { year } })).status, 400, "no endorsing yourself");
  assert.equal((await run(H.endorseResearcher, { repo, principal: user("u-voter"), params: { id: target.id }, body: { year: year - 5 } })).status, 400, "closed years stay put");

  const one = await H.endorseResearcher({ repo, principal: user("u-voter"), params: { id: target.id }, body: { year } });
  assert.equal(one.json.endorsed[String(year)], 1);
  assert.deepEqual(one.json.youEndorsed, [year]);
  // Endorsing again takes it back rather than stacking.
  const off = await H.endorseResearcher({ repo, principal: user("u-voter"), params: { id: target.id }, body: { year } });
  assert.equal(off.json.endorsed[String(year)], 0);
  assert.deepEqual(off.json.youEndorsed, []);
});

test("who endorsed whom never leaves the server", async () => {
  const repo = fresh();
  const year = new Date().getFullYear();
  const target = await verifiedProfile(repo, "u-t2");
  await verifiedProfile(repo, "u-v2");
  await H.endorseResearcher({ repo, principal: user("u-v2"), params: { id: target.id }, body: { year } });

  const net = await H.network({ repo, principal: user("u-v2") });
  const seen = net.json.researchers.find((x) => x.id === target.id);
  assert.equal(seen.endorsements, undefined, "the voter list is stripped");
  assert.equal(seen.endorsed[String(year)], 1, "only the count goes out");
  assert.deepEqual(seen.youEndorsed, [year]);
  // Someone else cannot see that u-v2 was the one who endorsed.
  const third = await verifiedProfile(repo, "u-v3");
  const asThird = await H.network({ repo, principal: user("u-v3") });
  const seenByThird = asThird.json.researchers.find((x) => x.id === target.id);
  assert.equal(seenByThird.endorsements, undefined);
  assert.deepEqual(seenByThird.youEndorsed, [], "and it isn't attributed to them either");
  assert.ok(third.id);
});

test("points, percentiles and the leaderboard add up", async () => {
  const R = require("../src/lib/ranking");
  const people = [
    { id: "a", name: "Ada Byron", publications: [{ year: 2026, authorNames: ["Byron, A."] }, { year: 2026, authorNames: ["Other, B."] }], endorsed: { 2026: 2 } },
    { id: "b", name: "Bea Cole", publications: [{ year: 2026, authorNames: ["Cole, B."] }], endorsed: {} },
    { id: "c", name: "Cid Dee", publications: [{ year: 2026, authorNames: ["Dee, C."] }], endorsed: {} },
    { id: "d", name: "Dot Eve", publications: [{ year: 2025, authorNames: ["Eve, D."] }], endorsed: {} },
  ];
  // 2 publications (20) + 1 as first author (5) + 2 endorsements (8)
  const a = R.scoreFor(people[0], 2026);
  assert.deepEqual([a.publications, a.firstAuthor, a.endorsements, a.points], [2, 1, 2, 33]);

  const s = R.standings(people, 2026);
  assert.equal(s.get("a").rank, 1);
  assert.equal(s.get("b").rank, 2);
  assert.equal(s.get("c").rank, 2, "a tie shares a rank");
  assert.equal(s.get("b").percentile, s.get("c").percentile, "and shares a percentile");
  // Nothing recorded that year is unranked, not last.
  assert.equal(s.get("d").percentile, null);
  assert.equal(s.get("d").rank, null);
  // Midpoint percentile rank: never a flat 0 for the bottom or 100 for the top.
  assert.ok(s.get("a").percentile < 100 && s.get("b").percentile > 0);

  const board = R.leaderboard(people, 2026);
  assert.deepEqual(board.map((x) => x.researcher.id), ["a", "b", "c"], "unranked people are left off");
});

test("a researcher's score reads the same from the stored map or the counts the API sends", async () => {
  const R = require("../src/lib/ranking");
  const stored = { id: "x", name: "Dr. Amara Nwosu", publications: [{ year: 2026, authorNames: ["Nwosu, A."] }], endorsements: { 2026: { v1: "d", v2: "d" } } };
  const sent = { id: "x", name: "Dr. Amara Nwosu", publications: [{ year: 2026, authorNames: ["Nwosu, A."] }], endorsed: { 2026: 2 } };
  assert.deepEqual(R.scoreFor(stored, 2026), R.scoreFor(sent, 2026));
  assert.equal(R.scoreFor(stored, 2026).firstAuthor, 1, "a Harvard author string matches the display name");
});

/* ---------- disciplines, profile visibility, DOIs ---------- */

test("a profile carries a discipline and a visibility, both checked against their lists", async () => {
  const repo = fresh();
  const { DISCIPLINES } = require("../src/lib/lists");
  assert.deepEqual(DISCIPLINES, ["Science", "Technology", "Engineering", "Mathematics"]);

  const r = await H.putProfile({ repo, principal: user("u-disc"), body: profile({ handle: "disc-one", discipline: "Technology", visibility: "public" }) });
  assert.equal(r.json.discipline, "Technology");
  assert.equal(r.json.visibility, "public");

  // Left out, a profile is private and unfiled: neither is guessed for them.
  const plain = await H.putProfile({ repo, principal: user("u-disc2"), body: profile({ handle: "disc-two" }) });
  assert.equal(plain.json.visibility, "private");
  assert.equal(plain.json.discipline, "");

  const bogus = await run(H.putProfile, { repo, principal: user("u-disc3"), body: profile({ handle: "disc-three", discipline: "Astrology" }) });
  assert.equal(bogus.status, 400);
  const bogusVis = await run(H.putProfile, { repo, principal: user("u-disc4"), body: profile({ handle: "disc-four", visibility: "everyone" }) });
  assert.equal(bogusVis.status, 400);
});

test("a private profile stays out of the public listing until it is made public", async () => {
  const repo = fresh();
  const before = (await H.publicData({ repo })).json.researchers.length;
  const r = await verifiedProfile(repo, "u-vis", { handle: "vis-one", visibility: "private" });
  assert.equal((await H.publicData({ repo })).json.researchers.length, before, "private changes nothing");

  await H.putProfile({ repo, principal: user("u-vis"), body: profile({ handle: "vis-one", visibility: "public" }) });
  // putProfile keeps the record's verification, so it qualifies for the public list now.
  const after = (await H.publicData({ repo })).json.researchers;
  assert.equal(after.length, before + 1);
  assert.ok(after.some((x) => x.id === r.id));
});

test("an unverified profile is never listed publicly, however it is set", async () => {
  const repo = fresh();
  const before = (await H.publicData({ repo })).json.researchers.length;
  await H.putProfile({ repo, principal: user("u-unv"), body: profile({ handle: "unv-one", visibility: "public" }) });
  assert.equal((await H.publicData({ repo })).json.researchers.length, before);
});

test("publication DOIs are normalised however they are pasted, and junk is refused", async () => {
  const repo = fresh();
  const pub = (doi, h) => profile({ handle: h, publications: [{ doi }] });
  for (const [given, want, h] of [
    ["10.1038/s41586-020-2649-2", "10.1038/s41586-020-2649-2", "doi-a"],
    ["https://doi.org/10.1145/3313831.3376234", "10.1145/3313831.3376234", "doi-b"],
    ["DOI: 10.1038/S41586-020-2649-2", "10.1038/s41586-020-2649-2", "doi-c"],
  ]) {
    const r = await H.putProfile({ repo, principal: user("u-" + h), crossref, body: pub(given, h) });
    assert.equal(r.json.publications[0].doi, want);
  }
  assert.equal((await run(H.putProfile, { repo, principal: user("u-doi-bad"), crossref, body: pub("not a doi", "doi-bad") })).status, 400);
});

test("what the client says about a publication is discarded; Crossref decides", async () => {
  const repo = fresh();
  // A researcher claiming a paper is theirs, first-authored, to win the first-author bonus.
  const r = await H.putProfile({
    repo, principal: user("u-liar"), crossref,
    body: profile({
      name: "Dr. Mallory Quick", handle: "mallory",
      publications: [{ doi: "10.1145/3313831.3376234", title: "My own important paper", authorNames: ["Quick, M."], venue: "Nature", year: 2026, citations: 99999 }],
    }),
  });
  const got = r.json.publications[0];
  assert.deepEqual(got.authorNames, ["Nwosu, A.", "Park, J."], "the claimed author list is thrown away");
  assert.equal(got.title, "Technostress and the always-on worker");
  assert.equal(got.year, 2024, "and the claimed year with it");
  assert.equal(got.citations, 137);
  // So the first-author bonus cannot be awarded to someone who is not the first author.
  const R = require("../src/lib/ranking");
  assert.equal(R.scoreFor(r.json, 2024).firstAuthor, 0);
  assert.equal(R.scoreFor(r.json, 2026).publications, 0, "and it is not scored in the year they claimed");
});

test("a DOI already on the profile is not fetched again, so an outage can't wipe the list", async () => {
  const repo = fresh();
  let calls = 0;
  const counting = async (doi) => { calls++; return crossref(doi); };
  const body = profile({ handle: "steady", publications: [{ doi: "10.1145/3313831.3376234" }] });
  await H.putProfile({ repo, principal: user("u-steady"), crossref: counting, body });
  assert.equal(calls, 1);
  // Saving again with the same DOI makes no further call...
  const again = await H.putProfile({ repo, principal: user("u-steady"), crossref: counting, body });
  assert.equal(calls, 1);
  assert.equal(again.json.publications.length, 1);
  // ...even when Crossref is down.
  const down = async () => { throw new HttpError(502, "Crossref is unreachable."); };
  const offline = await H.putProfile({ repo, principal: user("u-steady"), crossref: down, body });
  assert.equal(offline.json.publications[0].title, "Technostress and the always-on worker");
});

test("the discipline splits the leaderboard without changing how points are counted", async () => {
  const R = require("../src/lib/ranking");
  const people = [
    { id: "a", name: "Ada Byron", discipline: "Technology", publications: [{ year: 2026, authorNames: ["Byron, A."] }], endorsed: { 2026: 5 } },
    { id: "b", name: "Bea Cole", discipline: "Mathematics", publications: [{ year: 2026, authorNames: ["Cole, B."] }], endorsed: {} },
  ];
  // Ranked across everyone, Bea is behind Ada; ranked within her own discipline she leads it.
  assert.equal(R.standings(people, 2026).get("b").rank, 2);
  const maths = people.filter((p) => p.discipline === "Mathematics");
  assert.equal(R.standings(maths, 2026).get("b").rank, 1);
  // Filtering changes the field, never the score.
  assert.equal(R.scoreFor(people[1], 2026).points, R.standings(maths, 2026).get("b").points);
});

test("the public leaderboard ranks everyone, and a private row carries only its totals", async () => {
  const repo = fresh();
  const R = require("../src/lib/ranking");
  const pub = await H.publicData({ repo });
  const ranked = pub.json.ranked;
  const verified = seed.researchers.filter((r) => r.verified);

  // Everyone verified is in the standings, not just the publicly listed ones.
  assert.equal(ranked.length, verified.length);
  assert.ok(ranked.length > pub.json.researchers.length, "more ranked than listed");
  const priv = ranked.filter((r) => r.visibility === "private");
  assert.ok(priv.length > 0, "the seed has a private profile to rank");

  // A private row is a name, an institution, a discipline and the numbers. Nothing else
  // travels: no publications, no email, no handle or id to look the person up by.
  for (const r of priv) {
    assert.deepEqual(Object.keys(r).sort(), ["country", "discipline", "id", "institution", "name", "scores", "visibility"]);
    for (const s of Object.values(r.scores))
      assert.deepEqual(Object.keys(s).sort(), ["endorsements", "firstAuthor", "points", "publications", "year"]);
  }
  // A listed row may be opened, so it carries what a link needs.
  const open = ranked.find((r) => r.visibility === "public");
  assert.ok(open.publicId && open.handle);

  // Ranking from the compact rows gives exactly what ranking from the records gives.
  const year = new Date().getFullYear();
  const fromRows = R.standings(ranked, year);
  const fromRecords = R.standings(verified, year);
  for (const r of verified) {
    assert.equal(fromRows.get(r.id).points, fromRecords.get(r.id).points, r.name + " points");
    assert.equal(fromRows.get(r.id).rank, fromRecords.get(r.id).rank, r.name + " rank");
    assert.equal(fromRows.get(r.id).percentile, fromRecords.get(r.id).percentile, r.name + " percentile");
  }
});

test("the short bio is capped in words, not characters", async () => {
  const repo = fresh();
  const w = (n) => Array.from({ length: n }, (_, i) => "word" + i).join(" ");
  const ok250 = await H.putProfile({ repo, principal: user("u-bio"), crossref, body: profile({ handle: "bio-ok", bio: w(250) }) });
  assert.equal(ok250.status, 201);
  // Long words are fine; it is the count that matters.
  const long = await H.putProfile({ repo, principal: user("u-bio2"), crossref, body: profile({ handle: "bio-long", bio: "supercalifragilisticexpialidocious ".repeat(40).trim() }) });
  assert.equal(long.status, 201);
  const over = await run(H.putProfile, { repo, principal: user("u-bio3"), crossref, body: profile({ handle: "bio-over", bio: w(301) }) });
  assert.equal(over.status, 400);
  assert.match(over.json.error, /301/);
});

test("a publication records what kind of thing it is, from Crossref's own type", async () => {
  const { lookup } = require("../src/lib/crossref");
  const base = {
    title: ["A paper"],
    author: [{ family: "Nwosu", given: "Amara" }],
    issued: { "date-parts": [[2026]] },
    "container-title": ["Some Venue"],
  };
  const fetchOf = (type) => async () => ({ ok: true, status: 200, json: async () => ({ message: { ...base, type } }) });

  const kinds = {
    "journal-article": "Journal article",
    "proceedings-article": "Conference paper",
    "posted-content": "Preprint",
    "book-chapter": "Book chapter",
    "dataset": "Other",
  };
  for (const [type, kind] of Object.entries(kinds)) {
    const rec = await lookup("10.1234/x", fetchOf(type));
    assert.equal(rec.kind, kind, `${type} should store as ${kind}`);
  }
  // A record with no type at all is "Other" rather than a guess.
  const none = await lookup("10.1234/x", fetchOf(undefined));
  assert.equal(none.kind, "Other");
});

test("a profile photo is stored apart from the profile, and only what it claims to be", async () => {
  const repo = fresh();
  await H.putProfile({ repo, principal: user("u-pic"), crossref, body: profile({ handle: "pic-one", visibility: "public" }) });
  const me = (await repo.where("researchers", "userId", "u-pic"))[0];
  await repo.upsert("researchers", { ...me, verified: { at: "2026-01-05", domain: "example.edu" } });

  // A real 1x1 PNG, base64.
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const saved = await run(H.putPhoto, { repo, principal: user("u-pic"), body: { photo: png } });
  assert.equal(saved.status, 200);

  // The picture is in its own container; the profile carries only the fact of it, so the
  // directory payload doesn't grow by a photo per researcher.
  const after = (await repo.where("researchers", "userId", "u-pic"))[0];
  assert.ok(after.photo && after.photo.at, "the profile records that there is a photo");
  assert.ok(!JSON.stringify(after).includes("base64"), "the photo itself is not on the profile");
  assert.ok((await repo.get("photos", after.id)).dataUri.startsWith("data:image/png;base64,"));

  // Served by public id, to anyone, for a public profile.
  const got = await run(H.getPhoto, { repo, principal: null, params: { id: after.publicId } });
  assert.equal(got.status, 200);
  assert.equal(got.json.photo, png);

  // A file that says one thing and is another is refused.
  const liar = await run(H.putPhoto, { repo, principal: user("u-pic"), body: { photo: "data:image/png;base64,/9j/4AAQSkZJRg==" } });
  assert.equal(liar.status, 400);
  assert.match(liar.json.error, /not the kind of image/);

  // So is something that isn't an image at all.
  const text = await run(H.putPhoto, { repo, principal: user("u-pic"), body: { photo: "data:text/html;base64,PHNjcmlwdD4=" } });
  assert.equal(text.status, 400);

  // Editing the profile afterwards keeps the photo that is already there.
  await H.putProfile({ repo, principal: user("u-pic"), crossref, body: profile({ handle: "pic-one", bio: "A new bio entirely.", visibility: "public" }) });
  assert.ok((await repo.where("researchers", "userId", "u-pic"))[0].photo, "saving the form does not drop the photo");

  // Removing it takes the stored picture with it.
  assert.equal((await run(H.deletePhoto, { repo, principal: user("u-pic") })).status, 200);
  assert.equal(await repo.get("photos", after.id), null);
  assert.ok(!(await repo.where("researchers", "userId", "u-pic"))[0].photo);
});

test("a private profile's photo is for signed-in researchers, as the rest of it is", async () => {
  const repo = fresh();
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  await H.putProfile({ repo, principal: user("u-shy"), crossref, body: profile({ handle: "shy-one", visibility: "private" }) });
  await H.putPhoto({ repo, principal: user("u-shy"), body: { photo: png } });
  const shy = (await repo.where("researchers", "userId", "u-shy"))[0];

  assert.equal((await run(H.getPhoto, { repo, principal: null, params: { id: shy.id } })).status, 403);

  await H.putProfile({ repo, principal: user("u-peer"), crossref, body: profile({ handle: "peer-one" }) });
  assert.equal((await run(H.getPhoto, { repo, principal: user("u-peer"), params: { id: shy.id } })).status, 200);
});

test("deleting a profile takes its photo with it", async () => {
  const repo = fresh();
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  await H.putProfile({ repo, principal: user("u-gone"), crossref, body: profile({ handle: "gone-one" }) });
  await H.putPhoto({ repo, principal: user("u-gone"), body: { photo: png } });
  const me = (await repo.where("researchers", "userId", "u-gone"))[0];
  assert.ok(await repo.get("photos", me.id));

  await H.deleteResearcherProfile({ repo, principal: user("u-gone") });
  assert.equal(await repo.get("photos", me.id), null, "no orphan photo is left behind");
});

test("publication figures are worked out from the papers listed, with Crossref asked only for the counts", async () => {
  const repo = fresh();
  const dois = ["10.1/a", "10.1/b", "10.1/c", "10.1/d"];
  const year = new Date().getUTCFullYear();
  // A record whose citation counts are out of date, as they always are a month later.
  const pubs = dois.map((doi, i) => ({
    doi,
    title: `Paper ${i + 1}`,
    authors: "Nwosu, A.",
    authorNames: ["Nwosu, A."],
    venue: "Some Journal",
    kind: "Journal article",
    year: i < 2 ? year : year - 5,
    citations: 0,
    url: `https://doi.org/${doi}`,
  }));
  await H.putProfile({ repo, principal: user("u-fig"), crossref, body: profile({ handle: "fig-one" }) });
  const me = (await repo.where("researchers", "userId", "u-fig"))[0];
  await repo.upsert("researchers", { ...me, publications: pubs });

  const asked = [];
  const counts = async (list) => {
    asked.push(list);
    return new Map([
      ["10.1/a", 12],
      ["10.1/b", 7],
      ["10.1/c", 3],
      // 10.1/d deliberately missing: Crossref doesn't always answer for every DOI.
    ]);
  };

  const res = await run(H.fetchScholar, { repo, principal: user("u-fig"), body: {}, counts });
  assert.equal(res.status, 200);
  const m = res.json.metrics;

  assert.equal(m.source, "Crossref");
  assert.equal(m.works, 4, "works is the number of papers listed");
  assert.equal(m.citations, 22, "12 + 7 + 3, and the unanswered one keeps its 0");
  // 12 >= 1 and 7 >= 2 and 3 >= 3, but not 4 papers with 4 each.
  assert.equal(m.hIndex, 3);
  assert.equal(m.i10, 1, "only the paper with 12");
  assert.equal(m.recentWorks, 2, "the two from this year");

  // One batched call for the lot, not one per paper.
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0], dois);

  // The counts are written back onto the papers, stamped with the day they were taken.
  const saved = (await repo.where("researchers", "userId", "u-fig"))[0];
  assert.equal(saved.publications.find((p) => p.doi === "10.1/a").citations, 12);
  assert.ok(saved.publications.find((p) => p.doi === "10.1/a").citedAt);
  assert.equal(saved.publications.find((p) => p.doi === "10.1/d").citations, 0, "a DOI Crossref didn't answer for is left alone");

  // Nothing to count is a clear message rather than a page of zeroes.
  await H.putProfile({ repo, principal: user("u-bare"), crossref, body: profile({ handle: "bare-one" }) });
  const none = await run(H.fetchScholar, { repo, principal: user("u-bare"), body: {}, counts });
  assert.equal(none.status, 400);
  assert.match(none.json.error, /Add a publication by DOI first/);
});

test("citation counts are fetched in batches, and a DOI list longer than one batch takes more than one call", async () => {
  const { citationCounts } = require("../src/lib/crossref");
  const dois = Array.from({ length: 95 }, (_, i) => `10.9/${i}`);
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const asked = [...url.matchAll(/doi%3A|doi:([^,&]+)/g)].map((m) => m[1]).filter(Boolean);
    return {
      ok: true,
      status: 200,
      json: async () => ({ message: { items: asked.map((d) => ({ DOI: decodeURIComponent(d), "is-referenced-by-count": 2 })) } }),
    };
  };
  const counts = await citationCounts(dois, fetchImpl);
  assert.equal(calls.length, 3, "95 DOIs in batches of 40");
  assert.equal(counts.size, 95);
  assert.equal(counts.get("10.9/0"), 2);
  // Duplicates are asked about once.
  calls.length = 0;
  await citationCounts(["10.9/x", "10.9/x", "10.9/y"], fetchImpl);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /rows=2/);
});

test("deleting what you have frees your email address to register with again", async () => {
  process.env.AUTH_SECRET = "test-secret-at-least-16-chars";
  const A = require("../src/lib/accounts");
  const email = "sradan@arden.ac.uk";
  const pw = "a long enough one";
  const signIn = async (repo) => A.readSession((await H.signInAccount({ repo, body: { email, password: pw } })).cookie.split(";")[0].split("=")[1]);
  // The account is stored under a hash of the address, not the address itself, so the
  // id has to come from the session rather than be guessed at.
  const accountDoc = (repo, me) => repo.get("accounts", A.accountIdFrom(me.userId));

  // Register, set a profile up, then delete the profile — which is what the screen
  // promises can be followed by registering again with the same address.
  const repo = fresh();
  await H.registerAccount({ repo, body: { email, password: pw, name: "S Radan" } });
  const me = await signIn(repo);
  assert.ok(await accountDoc(repo, me), "the login should exist to begin with");
  await H.putProfile({ repo, principal: me, body: profile({ name: "S Radan", handle: "sradan", email }) });
  assert.equal((await H.deleteResearcherProfile({ repo, principal: me })).json.deleted, true);

  // The account went with it, so the address is free. Before this fix the profile was
  // gone but the login stayed, and registering again was refused by a record with
  // nothing attached to it — leaving the person unable to use their own address.
  assert.ok(!(await accountDoc(repo, me)), "the login should have gone with the profile");
  assert.equal((await H.registerAccount({ repo, body: { email, password: pw, name: "S Radan" } })).status, 201);

  // Same on the participant side.
  const repo2 = fresh();
  await H.registerAccount({ repo: repo2, body: { email, password: pw, name: "S Radan" } });
  const p = await signIn(repo2);
  await H.putParticipant({ repo: repo2, principal: p, body: { name: "S Radan", email, age: 30, country: "United Kingdom" } });
  await H.deleteParticipant({ repo: repo2, principal: p });
  assert.ok(!(await accountDoc(repo2, p)), "the login should have gone with the participant profile");
  assert.equal((await H.registerAccount({ repo: repo2, body: { email, password: pw, name: "S Radan" } })).status, 201);
});

test("an account with the other kind of profile still on it is not closed behind their back", async () => {
  process.env.AUTH_SECRET = "test-secret-at-least-16-chars";
  const A = require("../src/lib/accounts");
  const repo = fresh();
  const email = "both@arden.ac.uk";
  const pw = "a long enough one";
  await H.registerAccount({ repo, body: { email, password: pw, name: "Both Sides" } });
  const me = A.readSession((await H.signInAccount({ repo, body: { email, password: pw } })).cookie.split(";")[0].split("=")[1]);
  const id = A.accountIdFrom(me.userId);

  // A researcher profile is refused a participant one, but not the other way about, so
  // this order gets both onto one account. Deleting one of them should not take away
  // the other's applications along with the login they both sign in with.
  await H.putParticipant({ repo, principal: me, body: { name: "Both Sides", email, age: 30, country: "United Kingdom" } });
  await H.putProfile({ repo, principal: me, body: profile({ name: "Both Sides", handle: "bothsides", email }) });

  await H.deleteResearcherProfile({ repo, principal: me });
  assert.ok(await repo.get("accounts", id), "the login should survive while another profile is on it");
  assert.ok((await H.me({ repo, principal: me })).json.participant, "and that profile should still be reachable");

  // Once that is gone too, the login goes.
  await H.deleteParticipant({ repo, principal: me });
  assert.ok(!(await repo.get("accounts", id)), "the login should be gone");
});

test("closing an account removes everything held under it", async () => {
  process.env.AUTH_SECRET = "test-secret-at-least-16-chars";
  const A = require("../src/lib/accounts");
  const repo = fresh();
  const email = "quits@arden.ac.uk";
  const pw = "a long enough one";
  const signIn = async () => A.readSession((await H.signInAccount({ repo, body: { email, password: pw } })).cookie.split(";")[0].split("=")[1]);

  // A login with nothing on it — somebody who registered and never finished, or who
  // deleted a profile before deletions took the account with them. This is the only way
  // out of that for them: without it the address is theirs and unusable.
  await H.registerAccount({ repo, body: { email, password: pw, name: "Quits" } });
  let me = await signIn();
  const id = A.accountIdFrom(me.userId);
  assert.ok(await repo.get("accounts", id));
  assert.equal((await H.deleteAccount({ repo, principal: me })).json.deleted, true);
  assert.ok(!(await repo.get("accounts", id)), "closing it should remove the login");
  assert.equal((await H.registerAccount({ repo, body: { email, password: pw, name: "Quits" } })).status, 201);

  // With a profile on it, closing goes through the same deletion the profile screen
  // uses, so nothing is left behind and nothing skips that handler's care.
  me = await signIn();
  await H.putProfile({ repo, principal: me, body: profile({ name: "Quits", handle: "quits", email }) });
  await H.deleteAccount({ repo, principal: me });
  assert.equal((await H.me({ repo, principal: me })).json.researcher, null);
  assert.ok(!(await repo.get("accounts", A.accountIdFrom(me.userId))), "and the login with it");

  // A group other people are in cannot be left without a lead, so closing stops for the
  // same reason deleting the profile does rather than quietly stranding it.
  await H.registerAccount({ repo, body: { email, password: pw, name: "Quits" } });
  me = await signIn();
  const prof = await H.putProfile({ repo, principal: me, body: profile({ name: "Quits", handle: "quits2", email }) });
  await repo.upsert("researchers", { ...(await repo.get("researchers", prof.json.id)), verified: { method: "institution-email", domain: "arden.ac.uk", at: "2026-09-01" }, idVerified: { at: "2026-09-02" } });
  const other = await verifiedProfile(repo, "u-member");
  const g = await H.createGroup({ repo, principal: me, body: { name: "Quits Lab", institution: "Arden", country: "United Kingdom", field: "Computer science", email: "lab@arden.ac.uk", summary: "A lab.", about: "We study things at a lab." } });
  await H.updateGroup({ repo, principal: me, params: { id: g.json.id }, body: { ...g.json, members: [{ researcherId: other.id, role: "Member" }] } });
  const stuck = await run(H.deleteAccount, { repo, principal: me });
  assert.equal(stuck.status, 409);
  assert.ok(await repo.get("accounts", A.accountIdFrom(me.userId)), "and the login stays while it is refused");

  // A Microsoft or GitHub identity is the provider's, so there is nothing here to close
  // and saying so beats removing a profile and calling it done.
  const refused = await run(H.deleteAccount, { repo, principal: user("gh-1") });
  assert.equal(refused.status, 409);
  assert.match(refused.json.error, /Microsoft or GitHub/);
});

test("a visitor is told how many groups someone is in, without being told who else is", async () => {
  const repo = fresh();
  const lead = await verifiedProfile(repo, "u-lead", { name: "Gia Lead", handle: "gialead", visibility: "public" });
  const mate = await verifiedProfile(repo, "u-mate", { name: "Sam Mate", handle: "sammate", visibility: "public" });
  const open = await H.createGroup({
    repo, principal: user("u-lead"),
    body: { name: "Open Lab", institution: "Arden", country: "United Kingdom", field: "Computer science", email: "l@a.ac.uk", summary: "A lab.", about: "We study things at a lab.", visibility: "public", members: [{ researcherId: mate.id, role: "Member" }] },
  });
  assert.ok(open.json.id);

  const pub = (await H.publicData({ repo })).json;
  const g = pub.groups.find((x) => x.name === "Open Lab");

  // The names stay behind the sign-in, as they always have.
  assert.equal(g.members, undefined, "a visitor's copy carries no member list");
  assert.equal(g.memberCount, 2);

  // But the passport can still say how many groups each person is in. Counting the
  // (absent) members client-side gave a confident "0 research groups" for somebody
  // plainly in one, which is what this count replaces.
  assert.equal(pub.groupCounts[lead.id], 1, "the lead is counted, not just listed members");
  assert.equal(pub.groupCounts[mate.id], 1);

  // A private group is not counted, so the number never says more than the page does.
  await H.createGroup({
    repo, principal: user("u-lead"),
    body: { name: "Quiet Lab", institution: "Arden", country: "United Kingdom", field: "Computer science", email: "q@a.ac.uk", summary: "A lab.", about: "We study things quietly here.", visibility: "private" },
  });
  const after = (await H.publicData({ repo })).json;
  assert.equal(after.groups.some((x) => x.name === "Quiet Lab"), false);
  assert.equal(after.groupCounts[lead.id], 1, "a private group stays out of the public count");
});

test("a study can only carry a picture we actually have, and the web and API copies agree", async () => {
  const vm = require("node:vm");
  const src = fs
    .readFileSync(path.join(__dirname, "../../web/src/lib/covers.js"), "utf8")
    .replace(/export (const|function)/g, "$1");
  const ctx = {};
  vm.runInNewContext(src + ";__out = { ids: COVER_IDS, hits: (q, n) => searchCovers(q, n).map((c) => c.id), src: coverSrc };", ctx);
  const api = require("../src/lib/covers");
  const { FIELDS } = require("../src/lib/lists");
  const ALL = api.COVERS.length;

  // The two copies hold the same pictures and rank a search the same way.
  //
  // When this fails it is almost always because one of the two files was updated and the
  // other was not, so say which rather than printing two long arrays and leaving the
  // reader to spot the difference.
  const web = JSON.parse(JSON.stringify(ctx.__out.ids));
  if (web.length !== api.COVER_IDS.length) {
    const [behind, ahead] = web.length < api.COVER_IDS.length ? ["web/src/lib/covers.js", "api/src/lib/covers.js"] : ["api/src/lib/covers.js", "web/src/lib/covers.js"];
    assert.fail(
      `The two copies of the picture catalogue have drifted: ${behind} has ${Math.min(web.length, api.COVER_IDS.length)} ` +
        `pictures and ${ahead} has ${Math.max(web.length, api.COVER_IDS.length)}. They are mirrors of each other and have to be ` +
        `changed together \u2014 copy ${ahead} over ${behind}, keeping the first two lines of each (one is CommonJS, the other ` +
        `uses export), and run the tests again.`
    );
  }
  assert.deepEqual(web, api.COVER_IDS, "the two copies list the same pictures in the same order");
  for (const q of ["robot", "ai", "online", "brain", "Medicine", "Public health", "transport", "zzz", ""]) {
    assert.deepEqual(
      JSON.parse(JSON.stringify(ctx.__out.hits(q, ALL))),
      api.searchCovers(q, ALL).map((c) => c.id),
      `search for "${q}" should agree`
    );
  }
  assert.equal(ctx.__out.src("railway"), api.coverSrc("railway"));

  // Every discipline a study can be filed under finds a picture. Somebody choosing
  // "Linguistics" should not open the picker to nothing.
  for (const f of FIELDS) {
    if (f === "Other") continue;
    assert.ok(api.searchCovers(f).length > 0, `${f} should match at least one picture`);
  }
  // And every picture is reachable by typing, not just by being in the list.
  for (const c of api.COVERS) {
    assert.ok(api.searchCovers(c.label, ALL).some((h) => h.id === c.id), `${c.id} should be findable by its own label`);
    const own = c.tags.find((t) => !FIELDS.includes(t));
    assert.ok(api.searchCovers(own, ALL).some((h) => h.id === c.id), `${c.id} should be findable by "${own}"`);
  }

  // The words someone would actually use land on the right picture.
  assert.equal(api.searchCovers("robot")[0].id, "robot-human-hands");
  assert.equal(api.searchCovers("internet")[0].id, "network-cables");
  assert.equal(api.searchCovers("mri")[0].id, "medical-scans");
  assert.equal(api.searchCovers("commute")[0].id, "railway");
  assert.equal(api.searchCovers("qwertyuiop").length, 0);

  // A card draws whatever the study names, so anything we do not recognise is refused
  // rather than stored and drawn later, and never turned into a path.
  for (const bad of ["../../etc/passwd", "https://example.com/x.png", "<script>", "", null, undefined, 0]) {
    assert.equal(api.isCover(bad), false, `${JSON.stringify(bad)} should not be a picture`);
    assert.equal(api.coverSrc(bad), null, `${JSON.stringify(bad)} should have no path`);
  }
  // The files the catalogue promises are actually there to serve.
  for (const c of api.COVERS) {
    const f = path.join(__dirname, "../../web/public/img/covers", c.id + ".webp");
    assert.ok(fs.existsSync(f), `${c.id}.webp should exist in web/public/img/covers`);
  }

  const repo = fresh();
  const me = await verifiedProfile(repo, "u-cov", { name: "Cov Lead", handle: "covlead" });
  assert.ok(me.id);
  const post = async (cover) => (await H.createStudy({ repo, principal: user("u-cov"), body: { title: "Cover test", description: "A study about covers.", criteria: "18+", format: "Online", closesAt: soon(), ...TL(), cover } })).json;
  assert.equal((await post("robot-human-hands")).cover, "robot-human-hands");
  assert.equal((await post("https://example.com/evil.png")).cover, "", "an unknown picture is dropped, not stored");
  assert.equal((await post(undefined)).cover, "", "and no picture is fine");
});

test("the contact form: goes to one of our own addresses, once a minute, and never for a robot", async () => {
  const sent = [];
  const mailer = { send: async (m) => sent.push(m) };
  const msg = { name: "Amrit Kaur", email: "A.Kaur@example.com", message: "A question about posting a study." };

  // Nothing to say, or next to nothing, is not a message.
  assert.equal((await run(H.contactSend, { body: { ...msg, message: "" }, mailer })).status, 400);
  assert.equal((await run(H.contactSend, { body: { ...msg, message: "help" }, mailer })).status, 400);
  assert.equal((await run(H.contactSend, { body: { ...msg, email: "not-an-address" }, mailer })).status, 400);
  assert.equal(sent.length, 0, "none of those should have sent anything");

  // The topic picks which of our two addresses it goes to — the sender never does.
  assert.equal((await run(H.contactSend, { body: msg, mailer, now: 1000 })).status, 200);
  assert.equal(sent.length, 1);
  // General enquiries go to info@: partners@ was wrong, and this test asserted it.
  assert.equal(sent[0].to, "info@humainlabs.org");
  assert.equal(sent[0].replyTo, "a.kaur@example.com", "hitting Reply must write back to whoever wrote in");
  assert.equal(sent[0].replyToName, "Amrit Kaur");
  assert.ok(sent[0].text.includes("a.kaur@example.com"), "and it belongs in the body too, for anything that ignores the header");
  assert.ok(sent[0].text.includes("A question about posting a study."));

  const reported = await run(H.contactSend, { body: { ...msg, email: "b@example.com", topic: "report" }, mailer, now: 2000 });
  assert.equal(reported.status, 200);
  assert.equal(sent[1].to, "info@humainlabs.org");

  // A topic we do not have is refused rather than quietly treated as general.
  assert.equal((await run(H.contactSend, { body: { ...msg, email: "c@example.com", topic: "payroll" }, mailer, now: 3000 })).status, 400);

  // The same sender again straight away waits; a minute later they are fine.
  assert.equal((await run(H.contactSend, { body: msg, mailer, now: 4000 })).status, 429);
  assert.equal((await run(H.contactSend, { body: msg, mailer, now: 1000 + 60 * 1000 + 1 })).status, 200);

  // The hidden field no person can see. Filled in, it is a robot: answered the same
  // way, and nothing sent.
  const before = sent.length;
  const trap = await run(H.contactSend, { body: { ...msg, email: "d@example.com", website: "http://spam" }, mailer, now: 9e6 });
  assert.equal(trap.status, 200, "a robot is told what a person is told");
  assert.equal(sent.length, before, "but nothing goes anywhere");

  // With no mail service there is nowhere for it to go, and we say so.
  const had = process.env.DEV_SHOW_CODES;
  delete process.env.DEV_SHOW_CODES;
  const none = await run(H.contactSend, { body: { ...msg, email: "e@example.com" }, mailer: null, now: 9e6 });
  assert.equal(none.status, 503);
  // Except in development, where it is taken so the form can be worked through, and
  // says for itself that nothing was sent.
  process.env.DEV_SHOW_CODES = "1";
  const dev = await run(H.contactSend, { body: { ...msg, email: "f@example.com" }, mailer: null, now: 9e6 });
  assert.equal(dev.status, 200);
  assert.equal(dev.json.sent, false, "development must not claim it went");
  if (had === undefined) delete process.env.DEV_SHOW_CODES;
  else process.env.DEV_SHOW_CODES = had;
});

test("the recruitment forecast: counts who could apply, is honest about how little it knows, and names nobody", async () => {
  const { forecast } = require("../src/lib/forecast");
  // Thirty could apply; ten of them are not in the study's country.
  const people = [
    ...Array.from({ length: 20 }, () => ({ country: "United Kingdom", ready: true })),
    ...Array.from({ length: 10 }, () => ({ country: "Germany", ready: true })),
    // Signed up but not verified, so they cannot apply however well they fit.
    ...Array.from({ length: 50 }, () => ({ country: "United Kingdom", ready: false })),
  ];
  const here = { participants: people, country: "United Kingdom", field: "Psychology" };

  // With nothing finished, there is no rate to quote and it must not invent one.
  const cold = forecast({ ...here, want: 100, format: "Online", studies: [], applications: [] });
  assert.equal(cold.ready, 30, "only verified people are prospects");
  assert.equal(cold.here, 20);
  assert.equal(cold.likely, null, "no history must mean no number, not a guess");
  assert.equal(cold.fillRate, null);
  assert.equal(cold.short, true, "asking for 100 against a pool of 30 is short");
  assert.equal(cold.ceiling, 30, "the pool is the ceiling whatever else is true");

  // Two studies is still not enough to be a guide.
  const made = (n, got) =>
    Array.from({ length: n }, (_, i) => ({ id: `s${i}`, field: "Psychology", participantsWanted: 10, got: got[i] }));
  const rows = (ss) => ss.flatMap((s) => Array.from({ length: s.got }, () => ({ studyId: s.id })));
  const thin = made(2, [10, 10]);
  assert.equal(forecast({ ...here, want: 10, studies: thin, applications: rows(thin) }).likely, null);

  // Six studies in the field: the median share of places filled, not the mean, so one
  // runaway study cannot drag it.
  const six = made(6, [2, 5, 10, 8, 3, 10]); // shares .2 .5 1 .8 .3 1 -> median .65
  const warm = forecast({ ...here, want: 20, format: "Online", studies: six, applications: rows(six) });
  assert.equal(warm.fillRate, 0.65);
  assert.equal(warm.basis, 6);
  assert.equal(warm.sameField, true, "six in one field is a better guide than the whole site");
  assert.equal(warm.likely, 13, "20 places at 65%");

  // A study drawing twice the applicants it needed still only counts as filled.
  const over = made(3, [40, 40, 40]);
  assert.equal(forecast({ ...here, want: 10, studies: over, applications: rows(over) }).fillRate, 1);

  // Distance is worth raising when somebody has to turn up, and not otherwise.
  const common = { ...here, want: 10, studies: six, applications: rows(six) };
  assert.equal(forecast({ ...common, format: "Online" }).distanceMatters, false);
  assert.equal(forecast({ ...common, format: "In person" }).distanceMatters, true);

  // Nothing about any individual may come back — the researcher learns how many, never who.
  const out = forecast({ ...common, format: "In person" });
  const text = JSON.stringify(out);
  assert.ok(!/country|name|email|United Kingdom|Germany/i.test(text), `the forecast leaked detail: ${text}`);
  assert.deepEqual(Object.values(out).filter((v) => typeof v === "object" && v !== null), [], "counts only, no rows");
});

test("the forecast endpoint only answers researchers, and counts the people who could actually apply", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  const before = (await repo.all("participants")).filter((p) => p.emailVerified && p.idVerified).length;

  // One who has done both checks, one who has done neither.
  await participant(repo, "pv");
  await repo.upsert("participants", { id: "p:raw", userId: "u:raw", name: "Raw", email: "raw@x.com", age: 30, country: "United Kingdom" });

  const body = { participantsWanted: 5, field: "Psychology", country: "United Kingdom", format: "Online" };
  const out = await run(H.studyForecast, { repo, principal: user("u1"), body });
  assert.equal(out.status, 200);
  assert.equal(out.json.ready, before + 1, "the verified one counts and the unverified one does not");
  assert.equal(out.json.asked, 5);
  assert.equal(out.json.likely === null || typeof out.json.likely === "number", true);

  const stranger = await run(H.studyForecast, { repo, principal: user("nobody"), body });
  assert.ok(stranger.status === 401 || stranger.status === 403, `only researchers may read the pool: got ${stranger.status}`);
});

test("the web and API copies of the forecast agree", async () => {
  const vm = require("node:vm");
  // The forecast leans on the eligibility rules, so both files go into the context —
  // the import line between them is dropped, since in here they are one script.
  const read = (f) =>
    fs
      .readFileSync(path.join(__dirname, "../../web/src/lib", f), "utf8")
      .replace(/export (const|function)/g, "$1")
      .replace(/^import .*$/gm, "");
  const ctx = {};
  vm.runInNewContext(read("eligibility.js") + "\n" + read("forecast.js") + ";__out = forecast;", ctx);
  const api = require("../src/lib/forecast");

  // The preview works the same sums out in the browser as the live site does on the
  // server, so a researcher is not told two different things about the same study.
  // When this fails one file was changed and the other was not.
  const cases = [
    { want: 0, participants: [], studies: [], applications: [] },
    { want: 100, country: "United Kingdom", format: "In person", participants: [{ country: "United Kingdom", ready: true }, { country: "Spain", ready: true }, { country: "Spain", ready: false }], studies: [], applications: [] },
    {
      want: 20, field: "Psychology", country: "Kenya", format: "Online",
      participants: Array.from({ length: 12 }, (_, i) => ({ country: i % 3 ? "Kenya" : "Spain", ready: i % 4 !== 0 })),
      studies: Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, field: i < 6 ? "Psychology" : "Biology", participantsWanted: 10 })),
      applications: [0, 1, 2, 3, 4, 5, 6].flatMap((i) => Array.from({ length: [1, 4, 9, 10, 2, 7, 3][i] }, () => ({ studyId: `s${i}` }))),
    },
  ];
  // Through JSON because an object built inside a vm context carries that context's
  // own Object.prototype, and this suite's assert is the strict one, which compares
  // prototypes. What is being checked is the numbers, not where they were made.
  const plain = (o) => JSON.parse(JSON.stringify(o));
  for (const c of cases) {
    assert.deepEqual(
      plain(ctx.__out(c)),
      plain(api.forecast(c)),
      `web/src/lib/forecast.js and api/src/lib/forecast.js have drifted. They are mirrors and have to be changed ` +
        `together — copy one over the other, keeping the first lines of each (one is CommonJS, the other uses export), ` +
        `and run the tests again.`
    );
  }
});

test("screening: three answers, not two, and declining to say is an answer", async () => {
  const EL = require("../src/lib/eligibility");
  const e = EL.normalizeEligibility(
    { ageMin: 18, ageMax: 25, countries: ["United Kingdom"], languages: ["English", "Welsh"], employment: ["Student"] },
    ["United Kingdom", "Spain"]
  );
  // Only values we know survive. "Welsh" is not on our list, so it is dropped rather
  // than quietly screening everybody out.
  assert.deepEqual(e.languages, ["English"]);
  assert.deepEqual(e.countries, ["United Kingdom"]);

  const fits = { age: 22, country: "United Kingdom", languages: ["English"], employment: "Student" };
  assert.equal(EL.matchParticipant(fits, e).verdict, "yes");

  // Ruled out, and told which criterion did it — they are the one who has to act.
  const old = EL.matchParticipant({ ...fits, age: 40 }, e);
  assert.equal(old.verdict, "no");
  assert.match(old.why, /25 and under/);
  assert.equal(EL.matchParticipant({ ...fits, country: "Spain" }, e).verdict, "no");

  // Blank is unknown, never "no": they are not unsuitable, they are unanswered.
  const quiet = EL.matchParticipant({ ...fits, employment: "" }, e);
  assert.equal(quiet.verdict, "unknown");
  assert.match(quiet.why, /employment/);

  // A study that screens on nothing takes everybody, and must never read as the opposite.
  const open = EL.normalizeEligibility({}, []);
  assert.equal(EL.screensOnNothing(open), true);
  assert.equal(EL.matchParticipant({ age: 80 }, open).verdict, "yes");

  // Declining to state your sex is an answer we keep and honour: a study screening on
  // it cannot count you either way, so you are unknown rather than refused.
  const bySex = EL.normalizeEligibility({ sex: ["Female"] }, []);
  assert.equal(EL.matchParticipant({ age: 30, sex: EL.DECLINED }, bySex).verdict, "unknown");
  assert.equal(EL.matchParticipant({ age: 30, sex: "Male" }, bySex).verdict, "no");

  // A range entered the wrong way round is a slip, not a study nobody can join.
  const flipped = EL.normalizeEligibility({ ageMin: 60, ageMax: 20 }, []);
  assert.deepEqual([flipped.ageMin, flipped.ageMax], [20, 60]);
  assert.equal(EL.matchParticipant({ age: 30 }, flipped).verdict, "yes");

  assert.deepEqual(EL.tally([fits, { ...fits, age: 40 }, { ...fits, employment: "" }], e), { yes: 1, no: 1, unknown: 1 });
});

test("screening decides who may apply, and says which criterion stopped them", async () => {
  const repo = fresh();
  const me = await verifiedProfile(repo, "u1");
  const study = await H.createStudy({
    repo, principal: user("u1"),
    body: {
      title: "Reading under time pressure", field: "Psychology", country: "United Kingdom",
      description: "A short reading task.", criteria: "Students aged 18 to 25.",
      closesAt: soon(30), ...TL(),
      eligibility: { ageMin: 18, ageMax: 25, employment: ["Student"] },
    },
  });
  assert.equal(study.status, 201);
  assert.deepEqual(study.json.eligibility.employment, ["Student"]);

  const applyAs = async (id, over) => {
    await participant(repo, id, over);
    return run(H.apply, { repo, principal: user(id), body: applyBody(study.json.id) });
  };

  // Too old: refused, and told why.
  const old = await applyAs("p-old", { age: 44, employment: "Student" });
  assert.equal(old.status, 403);
  assert.match(old.json.error, /25 and under/);

  // Hasn't said what they do: also refused, but pointed at the profile rather than
  // told they don't qualify — it is a minute's work to fix.
  const quiet = await applyAs("p-quiet", { age: 20 });
  assert.equal(quiet.status, 403);
  assert.match(quiet.json.error, /employment/);
  assert.match(quiet.json.error, /profile/);

  // Matches: in.
  const good = await applyAs("p-good", { age: 20, employment: "Student" });
  assert.equal(good.status, 201);

  // An older study with no criteria still takes everybody.
  const open = await H.createStudy({
    repo, principal: user("u1"),
    body: { title: "Open to all", field: "Psychology", country: "United Kingdom", description: "Anyone.", criteria: "Anyone.", closesAt: soon(30), ...TL() },
  });
  const any = await run(H.apply, { repo, principal: user("p-old"), body: applyBody(open.json.id) });
  assert.equal(any.status, 201, "a study that screens on nothing must not screen out everybody");
});

test("the forecast counts against the study's own criteria", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  await participant(repo, "f-yes", { age: 20, country: "United Kingdom", employment: "Student" });
  await participant(repo, "f-no", { age: 50, country: "United Kingdom", employment: "Student" });
  await participant(repo, "f-quiet", { age: 20, country: "United Kingdom" });

  const ask = (eligibility) =>
    run(H.studyForecast, {
      repo, principal: user("u1"),
      body: { participantsWanted: 10, field: "Psychology", country: "United Kingdom", format: "Online", eligibility },
    });

  const open = await ask(undefined);
  assert.equal(open.json.screened, false, "no criteria means no screening");
  assert.equal(open.json.fit, open.json.ready);

  const tight = await ask({ ageMin: 18, ageMax: 25, employment: ["Student"] });
  assert.equal(tight.json.screened, true);
  assert.equal(tight.json.fit, 1, "one matches");
  assert.equal(tight.json.unfit, 1, "one is too old");
  assert.equal(tight.json.unanswered, 1, "one hasn't said what they do");
  assert.equal(tight.json.ceiling, 1, "screening lowers the ceiling, not just the warning");
  assert.ok(!JSON.stringify(tight.json).includes("f-yes"), "still counts only, names nobody");
});

test("the web and API copies of the screening rules agree", async () => {
  const vm = require("node:vm");
  const src = fs
    .readFileSync(path.join(__dirname, "../../web/src/lib/eligibility.js"), "utf8")
    .replace(/export (const|function)/g, "$1");
  const ctx = {};
  vm.runInNewContext(src + ";__out = { norm: normalizeEligibility, match: matchParticipant, lists: { EMPLOYMENT, EDUCATION, SEX, LANGUAGES } };", ctx);
  const api = require("../src/lib/eligibility");
  const plain = (o) => JSON.parse(JSON.stringify(o));

  // The browser decides who may apply before the server does, so if these two ever
  // disagree a person is told one thing and then another. When this fails one file
  // was changed and the other was not — copy one over the other, keeping the first
  // lines of each, and run the tests again.
  assert.deepEqual(plain(ctx.__out.lists), plain({ EMPLOYMENT: api.EMPLOYMENT, EDUCATION: api.EDUCATION, SEX: api.SEX, LANGUAGES: api.LANGUAGES }));

  const countries = ["United Kingdom", "Spain"];
  const rules = [
    {},
    { ageMin: 18, ageMax: 25 },
    { ageMin: 60, ageMax: 20, sex: ["Female"] },
    { countries: ["United Kingdom", "Nowhere"], languages: ["English", "Klingon"], employment: ["Student"], education: ["Doctorate"] },
  ];
  const folk = [
    { age: 22, country: "United Kingdom", languages: ["English"], employment: "Student", education: "Doctorate", sex: "Female" },
    { age: 44, country: "Spain", languages: [], employment: "", education: "", sex: api.DECLINED },
    { age: 16, country: "United Kingdom" },
  ];
  for (const r of rules) {
    assert.deepEqual(plain(ctx.__out.norm(r, countries)), plain(api.normalizeEligibility(r, countries)));
    const e = api.normalizeEligibility(r, countries);
    for (const p of folk) assert.deepEqual(plain(ctx.__out.match(p, e)), plain(api.matchParticipant(p, e)));
  }
});

test("money follows the stages: held when the experiment starts, earned when it is done", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  const study = (await run(H.createStudy, {
    repo, principal: user("u1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 2, rewardEach: 20 },
  })).json;
  const books = () => run(H.studyMoneyView, { repo, principal: user("u1"), params: { id: study.id } });

  // Nothing is paid up front. A study that has recruited nobody has spent nothing,
  // however many places it is offering.
  const start = await books();
  assert.equal(start.json.spent, 0);
  assert.equal(start.json.plan.total, 48, "2 places at £20 is £40 of rewards and £8 of fee");
  assert.equal(start.json.placesLeft, 2);

  const join = async (id) => {
    await participant(repo, id);
    return (await run(H.apply, { repo, principal: user(id), body: applyBody(study.id) })).json;
  };
  await withCard(repo, "u1");
  const step = (a) => run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id } , bill: BILL });

  // Confirming eligibility costs nothing — they can still be turned away at this point.
  const a = await join("p1");
  await step(a);
  assert.equal((await books()).json.spent, 0, "eligibility is not a commitment");

  // Starting the experiment is. From here they cannot be rejected, so the reward and
  // its fee are taken and set aside.
  await step(a);
  const held = await books();
  assert.equal(held.json.committed, 20);
  assert.equal(held.json.fee, 4);
  assert.equal(held.json.spent, 24);
  assert.equal(held.json.released, 0, "set aside is not the same as earned");
  assert.equal(held.json.placesLeft, 1);

  // Validation is not a payment either; completing is.
  await step(a);
  assert.equal((await books()).json.released, 0);
  await step(a);
  const done = await books();
  assert.equal(done.json.released, 20);
  assert.equal(done.json.owing, 20, "earned, and not yet sent anywhere");
  assert.equal(done.json.paid, 0);

  // A place that cannot be paid for is not a place: the second fills the study, the
  // third is turned away rather than quietly overspending.
  const b = await join("p2");
  await step(b);
  await step(b);
  assert.equal((await books()).json.placesLeft, 0);
  const c = await join("p3");
  await step(c);
  const over = await step(c);
  assert.equal(over.status, 409);
  assert.match(over.json.error, /places on this study are taken/);

  // The book is a list of what happened, not a number someone overwrote.
  const entries = (await books()).json.entries;
  assert.equal(entries.filter((e) => e.kind === "held").length, 2);
  assert.equal(entries.filter((e) => e.kind === "released").length, 1);
  assert.ok(entries.every((e) => e.note), "every entry says why it is there");

  // It is the researcher's own spending and nobody else's business.
  await verifiedProfile(repo, "u2", { handle: "other", email: "other@example.com" });
  assert.equal((await run(H.studyMoneyView, { repo, principal: user("u2"), params: { id: study.id } })).status, 403);
  assert.equal((await run(H.studyMoneyView, { repo, principal: user("p1"), params: { id: study.id } })).status, 403);
});

test("the web and API copies of the money rules agree", async () => {
  const vm = require("node:vm");
  const src = fs
    .readFileSync(path.join(__dirname, "../../web/src/lib/money.js"), "utf8")
    .replace(/export (const|function)/g, "$1");
  const ctx = {};
  vm.runInNewContext(src + ";__out = { fee: feeBreakdown, book: studyMoney, entry, rate: PLATFORM_FEE_RATE };", ctx);
  const api = require("../src/lib/money");
  const plain = (o) => JSON.parse(JSON.stringify(o));

  // Both copies work out what a study costs, and the preview shows a researcher the
  // figure before the server charges it. If they disagree, somebody is quoted one
  // price and billed another. When this fails one file was changed and the other was
  // not — copy one over the other, keeping the first lines of each.
  assert.equal(ctx.__out.rate, api.PLATFORM_FEE_RATE);
  for (const [places, reward] of [[0, 0], [1, 0.01], [20, 20], [100, 8], [3, 7.77], [10000, 0.5]])
    assert.deepEqual(plain(ctx.__out.fee(places, reward)), plain(api.feeBreakdown(places, reward)), `${places} x ${reward}`);

  const each = api.pence(8);
  const book = [
    api.entry({ kind: "held", studyId: "s", applicationId: "a", reward: each, fee: Math.round(each * 0.2) }),
    api.entry({ kind: "held", studyId: "s", applicationId: "b", reward: each, fee: Math.round(each * 0.2) }),
    api.entry({ kind: "returned", studyId: "s", applicationId: "b", reward: each, fee: Math.round(each * 0.2) }),
    api.entry({ kind: "released", studyId: "s", applicationId: "a", reward: each }),
    api.entry({ kind: "paid", studyId: "s", applicationId: "a", reward: each }),
  ];
  for (const study of [{ participantsWanted: 100, rewardEach: 8 }, { participantsWanted: 1, rewardEach: 8 }, {}])
    assert.deepEqual(plain(ctx.__out.book(book, study)), plain(api.studyMoney(book, study)));

  // A place given up frees the money again, and a place is counted once however many
  // entries mention it.
  const after = api.studyMoney(book, { participantsWanted: 100, rewardEach: 8 });
  assert.equal(after.taken, 1);
  assert.equal(after.committed, 8);
  assert.equal(after.paid, 8);
  assert.equal(after.owing, 0, "earned and sent, so nothing is outstanding");
});

test("finishing a study makes the money theirs; withdrawing is what sends it", async () => {
  const { stubStripe } = require("../src/lib/payouts");
  const pay = stubStripe();
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  const study = (await run(H.createStudy, {
    repo, principal: user("u1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 2, rewardEach: 20 },
  })).json;
  await participant(repo, "p1");
  const a = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(study.id) })).json;
  await withCard(repo, "u1");
  const step = () => run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay , bill: BILL });
  const mine = () => run(H.payoutState, { repo, principal: user("p1"), pay });

  // Before any of it: nothing earned, no account.
  assert.equal((await mine()).json.owed, 0);
  assert.equal((await mine()).json.hasAccount, false);

  // Setting up payouts needs somewhere to come back to, and makes one account only.
  assert.equal((await run(H.payoutSetup, { repo, principal: user("p1"), body: {}, pay })).status, 400);
  const first = await run(H.payoutSetup, { repo, principal: user("p1"), body: { returnUrl: "https://humainlabs.org/#/payouts" }, pay });
  assert.equal(first.status, 200);
  assert.ok(first.json.url);
  const idA = (await repo.get("participants", (await repo.where("participants", "userId", "p1"))[0]?.id || "")) || null;
  const saved = (await repo.all("participants")).find((x) => x.userId === "p1");
  assert.ok(saved.stripeAccountId, "the account is written down before they are sent anywhere");
  await run(H.payoutSetup, { repo, principal: user("p1"), body: { returnUrl: "https://humainlabs.org/#/payouts" }, pay });
  const after = (await repo.all("participants")).find((x) => x.userId === "p1");
  assert.equal(after.stripeAccountId, saved.stripeAccountId, "asking again must not make a second account");

  // Through to validation: still nothing owed and nothing sent.
  for (let i = 0; i < 3; i++) await step();
  assert.equal((await mine()).json.owed, 0);

  // Completed: the money is theirs, and waits for them to ask for it.
  const done = await step();
  assert.equal(done.status, 200);
  assert.equal((await mine()).json.owed, 20, "earned and waiting, not sent on its own");

  let book = (await run(H.studyMoneyView, { repo, principal: user("u1"), params: { id: study.id } })).json;
  assert.equal(book.released, 20);
  assert.equal(book.paid, 0, "nothing has moved yet");
  assert.equal(book.owing, 20);

  // Now they ask for it.
  const got = await run(H.payoutSweep, { repo, principal: user("p1"), pay });
  assert.equal(got.status, 200);
  assert.equal(got.json.paid, 20);
  assert.equal(got.json.stillOwed, 0);
  assert.equal((await mine()).json.owed, 0);

  book = (await run(H.studyMoneyView, { repo, principal: user("u1"), params: { id: study.id } })).json;
  assert.equal(book.paid, 20);
  assert.equal(book.entries.filter((e) => e.kind === "paid").length, 1, "paid once, not twice");

  // Asking again when the balance is empty is refused rather than sending nothing.
  assert.equal((await run(H.payoutSweep, { repo, principal: user("p1"), pay })).status, 409);
});

test("earning and being paid are separate: no bank details yet means owed, never lost", async () => {
  const { stubStripe } = require("../src/lib/payouts");
  const pay = stubStripe();
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  const study = (await run(H.createStudy, {
    repo, principal: user("u1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 2, rewardEach: 20 },
  })).json;
  await participant(repo, "p2");
  const a = (await run(H.apply, { repo, principal: user("p2"), body: applyBody(study.id) })).json;

  // They finish the study without ever setting up payouts.
  let last;
  await withCard(repo, "u1");
  for (let i = 0; i < 4; i++) last = await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay , bill: BILL });
  assert.equal(last.status, 200, "the researcher's step must not fail over the participant's paperwork");

  // Without payout details there is nothing to withdraw to, and saying so is better
  // than a transfer that fails somewhere they cannot see.
  assert.equal((await run(H.payoutSweep, { repo, principal: user("p2"), pay })).status, 409);

  // It is theirs all the same.
  const owed = await run(H.payoutState, { repo, principal: user("p2"), pay });
  assert.equal(owed.json.owed, 20, "earned and waiting, not forfeited");
  const book = (await run(H.studyMoneyView, { repo, principal: user("u1"), params: { id: study.id } })).json;
  assert.equal(book.released, 20);
  assert.equal(book.owing, 20);

  // They set payouts up later and sweep it; the stand-in treats returning from the
  // link as having finished onboarding.
  await run(H.payoutSetup, { repo, principal: user("p2"), body: { returnUrl: "https://humainlabs.org/#/payouts" }, pay });
  const swept = await run(H.payoutSweep, { repo, principal: user("p2"), pay });
  assert.equal(swept.status, 200);
  assert.equal(swept.json.paid, 20);
  assert.equal((await run(H.payoutState, { repo, principal: user("p2"), pay })).json.owed, 0);

  // Asking again is refused rather than answered with a cheerful zero, which is what
  // made the button look broken: it appeared to do nothing and said nothing.
  const again = await run(H.payoutSweep, { repo, principal: user("p2"), pay });
  assert.equal(again.status, 409);
  assert.match(again.json.error, /nothing to withdraw/i);

  // With no payment service at all, the stage still advances and the money is still
  // recorded as owed — the site does not stop because Stripe is not configured.
  const b = (await run(H.apply, { repo, principal: user("p2"), body: applyBody(study.id) })).status;
  assert.ok(b === 409 || b === 201);
  assert.equal((await run(H.payoutState, { repo, principal: user("p2"), pay: null })).json.available, false);
  assert.equal((await run(H.payoutSetup, { repo, principal: user("p2"), body: { returnUrl: "https://x.org/" }, pay: null })).status, 503);
});

test("the bell says the same thing on the server and in the preview", async () => {
  // Notifications are derived twice: once on the server for the live site, once in the
  // browser store for the preview. Two copies of a rule drift, so this runs one set of
  // records through both and insists they agree.
  const vm = require("node:vm");
  const src = fs
    .readFileSync(path.join(__dirname, "../../web/src/lib/store.js"), "utf8")
    .replace(/^import .*$/gm, "")
    .replace(/export (function|const|let) /g, "$1 ");
  const ctx = { useSyncExternalStore: () => {}, normCountry: (x) => x };
  vm.runInNewContext(src + ";__out = { pendingForMe, S, AUTH };", ctx);

  const repo = fresh();
  const me = await verifiedProfile(repo, "u-bell");
  const study = { id: "s-bell", title: "Bell study", researcherId: me.id, participantsWanted: 3, rewardEach: 10 };
  await repo.upsert("studies", study);
  // Participant records are keyed by a hash of the sign-in id, the same way the
  // handlers key them, or the server would not find the names.
  const pid = (userId) => "p-" + crypto.createHash("sha256").update(String(userId)).digest("hex").slice(0, 40);
  const parts = [
    { id: pid("u-a"), userId: "u-a", name: "Ann Applicant", country: "United Kingdom" },
    { id: pid("u-b"), userId: "u-b", name: "Ben Backout", country: "United Kingdom" },
    { id: pid("u-c"), userId: "u-c", name: "Cal Confirmed", country: "United Kingdom" },
    { id: pid("u-d"), userId: "u-d", name: "Dee Declined", country: "United Kingdom" },
  ];
  const apps = [
    // waiting on the researcher
    { id: "a-a", studyId: "s-bell", userId: "u-a", stage: 0, appliedAt: "2026-11-01" },
    // pulled out, researcher hasn't looked
    { id: "a-b", studyId: "s-bell", userId: "u-b", stage: 1, status: "withdrawn", withdrawnAt: "2026-11-02" },
    // moved on, participant hasn't looked
    { id: "a-c", studyId: "s-bell", userId: "u-c", stage: 2, seenStage: 1, stageDates: { 2: "2026-11-03" } },
    // turned away at eligibility
    { id: "a-d", studyId: "s-bell", userId: "u-d", stage: 1, status: "withdrawn", withdrawReason: "eligibility", withdrawnAt: "2026-11-04" },
  ];
  for (const p of parts) await repo.upsert("participants", p);
  for (const a of apps) await repo.upsert("applications", a);

  // The preview store, loaded with the same records.
  const { S, AUTH, pendingForMe } = ctx.__out;
  S.studies = [study];
  S.participants = parts;
  S.applications = apps;
  S.researchers = [];
  const kinds = (list) => JSON.stringify(list.map((n) => [n.kind, n.id, n.who || "", n.count || 0, n.study?.title || ""]).sort());

  // As the researcher: one new application and one withdrawal, and nothing of the
  // participants' own news.
  AUTH.researcher = { id: me.id };
  AUTH.participant = null;
  const serverR = await H.notificationsFor(repo, { userId: "u-bell" }, { researcher: await repo.get("researchers", me.id) });
  assert.equal(kinds(serverR), kinds(pendingForMe()));
  assert.deepEqual(serverR.map((n) => [n.kind, n.id, n.count]).sort(), [["applied", "applied:s-bell", 1], ["withdrew", "withdrew:s-bell", 1]]);

  // As a participant who has been moved on.
  AUTH.researcher = null;
  AUTH.participant = { userId: "u-c" };
  const serverC = await H.notificationsFor(repo, { userId: "u-c" }, { participant: await repo.get("participants", pid("u-c")) });
  assert.equal(kinds(serverC), kinds(pendingForMe()));
  assert.deepEqual(serverC.map((n) => [n.kind, n.stage]), [["stage", 2]]);

  // As a participant turned away at eligibility.
  AUTH.participant = { userId: "u-d" };
  const serverD = await H.notificationsFor(repo, { userId: "u-d" }, { participant: await repo.get("participants", pid("u-d")) });
  assert.equal(kinds(serverD), kinds(pendingForMe()));
  assert.deepEqual(serverD.map((n) => n.kind), ["ineligible"]);

  // A pile of applicants is one row, not forty, and it names the newest of them.
  const crowd = [...apps];
  for (let i = 0; i < 11; i++) {
    const uid = `u-crowd-${i}`;
    await repo.upsert("participants", { id: pid(uid), userId: uid, name: `Crowd ${i}`, country: "United Kingdom" });
    const a = { id: `a-crowd-${i}`, studyId: "s-bell", userId: uid, stage: 0, appliedAt: `2026-11-${10 + i}` };
    await repo.upsert("applications", a);
    crowd.push(a);
  }
  S.participants = [...parts, ...crowd.filter((a) => a.id.startsWith("a-crowd")).map((a, i) => ({ id: pid(a.userId), userId: a.userId, name: `Crowd ${i}`, country: "United Kingdom" }))];
  S.applications = crowd;
  AUTH.researcher = { id: me.id };
  AUTH.participant = null;
  const piled = await H.notificationsFor(repo, { userId: "u-bell" }, { researcher: await repo.get("researchers", me.id) });
  assert.equal(kinds(piled), kinds(pendingForMe()));
  const applied = piled.find((n) => n.kind === "applied");
  assert.equal(applied.count, 12);          // Ann plus the eleven
  assert.equal(applied.who, "Crowd 10");    // the newest of them
  assert.equal(piled.filter((n) => n.kind === "applied").length, 1);

  // Dismissing a row of people still waiting puts the notice away without deciding
  // anything — and the next person to apply brings it straight back.
  const seenOff = await H.dismissNotification({ repo, principal: { userId: "u-bell" }, params: { id: "applied:s-bell" } });
  assert.equal(seenOff.json.dismissed, 12);
  const quiet = await H.notificationsFor(repo, { userId: "u-bell" }, { researcher: await repo.get("researchers", me.id) });
  assert.equal(quiet.filter((n) => n.kind === "applied").length, 0, "the bell goes quiet");
  assert.equal((await repo.where("applications", "studyId", "s-bell")).filter((a) => (a.stage || 0) === 0 && a.status !== "withdrawn").length, 12, "but nobody was turned away");

  await repo.upsert("applications", { id: "a-late", studyId: "s-bell", userId: "u-late", stage: 0, appliedAt: "2026-11-30" });
  await repo.upsert("participants", { id: pid("u-late"), userId: "u-late", name: "Late Arrival", country: "United Kingdom" });
  const again = await H.notificationsFor(repo, { userId: "u-bell" }, { researcher: await repo.get("researchers", me.id) });
  const back = again.find((n) => n.kind === "applied");
  assert.ok(back, "a new applicant speaks up again");
  assert.equal(back.count, 1, "counting only the ones not yet seen");
  assert.equal(back.who, "Late Arrival");
  // Put it back as the rest of the test expects.
  await repo.remove("applications", "a-late", "s-bell");
  for (const a of await repo.where("applications", "studyId", "s-bell")) await repo.upsert("applications", { ...a, seenApplied: false });

  // Clearing a withdrawal notice clears every withdrawal behind it.
  await repo.upsert("applications", { id: "a-b2", studyId: "s-bell", userId: "u-b", status: "withdrawn", stage: 1, withdrawnAt: "2026-11-06" });
  const before = await H.notificationsFor(repo, { userId: "u-bell" }, { researcher: await repo.get("researchers", me.id) });
  assert.equal(before.find((n) => n.kind === "withdrew").count, 2);
  const cleared = await H.dismissNotification({ repo, principal: { userId: "u-bell" }, params: { id: "withdrew:s-bell" } });
  assert.equal(cleared.json.dismissed, 2);
  const afterW = await H.notificationsFor(repo, { userId: "u-bell" }, { researcher: await repo.get("researchers", me.id) });
  assert.equal(afterW.filter((n) => n.kind === "withdrew").length, 0);

  // Somebody else's study is not theirs to clear.
  const them = await verifiedProfile(repo, "u-other", { handle: "h-other" });
  void them;
  await assert.rejects(
    () => H.dismissNotification({ repo, principal: { userId: "u-other" }, params: { id: "withdrew:s-bell" } }),
    (e) => e.status === 403
  );

  // Reading clears it, on both sides, and only that one.
  await H.dismissNotification({ repo, principal: { userId: "u-c" }, params: { id: "stage:s-bell:a-c" } });
  S.applications = crowd.map((a) => (a.id === "a-c" ? { ...a, seenStage: 2 } : a));
  AUTH.researcher = null;
  AUTH.participant = { userId: "u-c" };
  assert.deepEqual(await H.notificationsFor(repo, { userId: "u-c" }, { participant: await repo.get("participants", pid("u-c")) }), []);
  // Compared as JSON: the vm context's array has a different prototype.
  assert.equal(JSON.stringify(pendingForMe()), "[]");
});

test("the books do not double-charge when the same instruction arrives twice", async () => {
  // A double-clicked button, a retried function call and a client resending after a
  // timeout all arrive as the same advance twice. The second must change nothing.
  const repo = fresh();
  const me = await verifiedProfile(repo, "u-idem", { handle: "h-idem" });
  const study = await H.createStudy({
    repo, principal: user("u-idem"),
    body: { title: "Charged once", field: "Psychology", country: "United Kingdom", description: "A short task.", criteria: "Adults.", participantsWanted: 2, rewardEach: 20, closesAt: "2027-06-01", eligibilityStart: "2027-01-05", eligibilityEnd: "2027-01-10", experimentStart: "2027-01-12", experimentEnd: "2027-02-01", validationEnd: "2027-02-10", endDate: "2027-02-15" },
  });
  const sid = study.json.id;
  await repo.upsert("applications", { id: "a-idem", studyId: sid, userId: "u-p", stage: 1, consent: true });

  const books = async () => {
    const { studyMoney } = require("../src/lib/money");
    return studyMoney(await repo.where("ledger", "studyId", sid), await repo.get("studies", sid));
  };

  await withCard(repo, "u-idem");
  await H.advanceApplication({ repo, principal: user("u-idem"), params: { id: "a-idem" }, bill: BILL });
  const once = await books();
  assert.equal(once.taken, 1);
  assert.equal(once.committed, 20);

  // The same held line written again — what a retry of that very call produces.
  const at = new Date().toISOString();
  await repo.upsert("ledger", { kind: "held", studyId: sid, applicationId: "a-idem", reward: 2000, fee: 400, at, note: "retry", id: `led:${sid}:a-idem:held` });
  const twice = await books();
  assert.equal(twice.taken, 1, "still one place");
  assert.equal(twice.committed, 20, "and still charged for one place");
  assert.equal((await repo.where("ledger", "studyId", sid)).filter((e) => e.kind === "held").length, 1, "one held line, not two");
  void me;
});

test("a place is charged for as it is taken, and a decline takes no place", async () => {
  const { stubBilling } = require("../src/lib/billing");
  const { studyMoney } = require("../src/lib/money");
  const repo = fresh();
  const bill = stubBilling();
  const me = await verifiedProfile(repo, "u-bill", { handle: "h-bill" });
  const study = await H.createStudy({
    repo, principal: user("u-bill"),
    body: { title: "Paid as we go", field: "Psychology", country: "United Kingdom", description: "A short task.", criteria: "Adults.", participantsWanted: 2, rewardEach: 20, closesAt: "2027-06-01", eligibilityStart: "2027-01-05", eligibilityEnd: "2027-01-10", experimentStart: "2027-01-12", experimentEnd: "2027-02-01", validationEnd: "2027-02-10", endDate: "2027-02-15" },
  });
  const sid = study.json.id;
  const apply = async (id) => repo.upsert("applications", { id, studyId: sid, userId: "u-" + id, stage: 1, consent: true });
  await apply("a1"); await apply("a2");

  // No card yet: a place cannot be taken, and nothing is written down.
  await assert.rejects(
    () => H.advanceApplication({ repo, principal: user("u-bill"), params: { id: "a1" }, bill }),
    (e) => e.status === 402
  );
  assert.equal((await repo.where("ledger", "studyId", sid)).length, 0, "a refused charge writes no ledger line");
  assert.equal((await repo.get("applications", "a1", sid)).stage, 1, "and the participant has not started");

  // Save a card, and the same advance goes through.
  await H.billingSetup({ repo, principal: user("u-bill"), bill });
  const card = await H.billingState({ repo, principal: user("u-bill"), bill });
  assert.equal(card.json.saved, true);
  assert.equal(card.json.last4, "4242");

  await H.advanceApplication({ repo, principal: user("u-bill"), params: { id: "a1" }, bill });
  const book = await repo.where("ledger", "studyId", sid);
  const held = book.find((e) => e.kind === "held");
  assert.ok(held, "the place is recorded");
  assert.ok(held.paymentId, "and carries the payment it was charged against");
  // £20 reward plus the 20% fee, charged as one payment of £24.
  assert.equal(studyMoney(book, await repo.get("studies", sid)).spent, 24);

  // A card that declines: the place is not taken and the participant has not started.
  const owner = await repo.get("researchers", me.id);
  await repo.upsert("researchers", { ...owner, cardPaymentMethodId: "pm_stub_0341" });
  await assert.rejects(
    () => H.advanceApplication({ repo, principal: user("u-bill"), params: { id: "a2" }, bill }),
    (e) => e.status === 402 && /declined/i.test(e.message)
  );
  assert.equal((await repo.get("applications", "a2", sid)).stage, 1, "nobody starts a study that cannot pay them");
  assert.equal((await repo.where("ledger", "studyId", sid)).filter((e) => e.kind === "held").length, 1, "and no second place is recorded");
});

test("with no billing configured, an experiment cannot start and nobody is promised money", async () => {
  // This test used to assert the opposite: that a deployment with no Stripe key ran as
  // it always had. It did run — and it quietly took places for nothing, completed
  // studies, and marked rewards earned that no money had been collected for. Found in
  // real data: a £20 reward sitting withdrawable with no charge behind it anywhere in
  // Stripe, which a participant would have been told was theirs.
  const repo = fresh();
  await verifiedProfile(repo, "u-nobill", { handle: "h-nobill" });
  const study = await H.createStudy({
    repo, principal: user("u-nobill"),
    body: { title: "No card needed", field: "Psychology", country: "United Kingdom", description: "A short task.", criteria: "Adults.", participantsWanted: 1, rewardEach: 20, closesAt: "2027-06-01", eligibilityStart: "2027-01-05", eligibilityEnd: "2027-01-10", experimentStart: "2027-01-12", experimentEnd: "2027-02-01", validationEnd: "2027-02-10", endDate: "2027-02-15" },
  });
  await repo.upsert("applications", { id: "a-nb", studyId: study.json.id, userId: "u-x", stage: 1, consent: true });

  const blocked = await run(H.advanceApplication, { repo, principal: user("u-nobill"), params: { id: "a-nb" }, bill: null });
  assert.equal(blocked.status, 402);
  // The researcher cannot fix this themselves, so it does not ask them to add a card.
  assert.ok(!/add a payment card/i.test(blocked.json.error), "not their fault and not their fix");
  assert.match(blocked.json.error, /can't take payments/i);

  // Refused before anything is written: no place held, no ledger line, nothing owed.
  const after = await repo.get("applications", "a-nb", study.json.id);
  assert.equal(after.stage, 1, "the participant has not been started on anything");
  assert.equal((await repo.where("ledger", "studyId", study.json.id)).length, 0, "no money recorded");
  assert.equal((await repo.where("claims", "studyId", study.json.id)).length, 0, "no place taken");

  // Everything that does not create an obligation still works.
  assert.equal((await H.billingState({ repo, principal: user("u-nobill"), bill: null })).json.billing, false);
  const earlier = await run(H.advanceApplication, { repo, principal: user("u-nobill"), params: { id: "a-nb2" }, bill: null });
  assert.equal(earlier.status, 404, "and an unrelated failure is still its own failure");
});

test("anyone can take away everything held about them, and nothing about anyone else", async () => {
  const repo = fresh();
  await verifiedProfile(repo, "u-exp", { handle: "h-exp" });
  const study = await H.createStudy({
    repo, principal: user("u-exp"),
    body: { title: "Exportable", field: "Psychology", country: "United Kingdom", description: "A short task.", criteria: "Adults.", participantsWanted: 2, rewardEach: 20, closesAt: "2027-06-01", eligibilityStart: "2027-01-05", eligibilityEnd: "2027-01-10", experimentStart: "2027-01-12", experimentEnd: "2027-02-01", validationEnd: "2027-02-10", endDate: "2027-02-15" },
  });
  const sid = study.json.id;
  await repo.upsert("applications", { id: "x-mine", studyId: sid, userId: "u-them", stage: 1 });
  await repo.upsert("applications", { id: "x-other", studyId: "s-elsewhere", userId: "u-stranger", stage: 1 });
  await H.putParticipant({ repo, principal: user("u-them"), body: { name: "Them Person", email: "them@example.com", age: 30, country: "United Kingdom" } });

  // A participant gets their own record and their own application, and no other.
  const theirs = (await H.exportMyData({ repo, principal: user("u-them") })).json;
  assert.equal(theirs.participantProfile.name, "Them Person");
  assert.deepEqual(theirs.applications.map((a) => a.id), ["x-mine"]);
  assert.equal(theirs.researcherProfile, null);
  const asText = JSON.stringify(theirs);
  assert.ok(!asText.includes("u-stranger"), "nobody else's records come with it");

  // The researcher gets their studies and the applications to them.
  const mine = (await H.exportMyData({ repo, principal: user("u-exp") })).json;
  assert.deepEqual(mine.studies.map((s) => s.id), [sid]);
  assert.deepEqual(mine.applications.map((a) => a.id), ["x-mine"]);

  // A password is never handed back, even to its owner: it is only a hash.
  const { accountUserId } = require("../src/lib/accounts");
  const made = await H.registerAccount({ repo, body: { name: "Pw Person", email: "pw-exp@example.com", password: "correct horse battery staple" }, ip: "198.51.100.7" });
  assert.equal(made.status, 201);
  const stored = (await repo.all("accounts")).find((a) => a.email === "pw-exp@example.com");
  const acct = (await H.exportMyData({ repo, principal: { userId: accountUserId(stored.id), provider: "password", details: stored.email } })).json;
  assert.equal(acct.account.email, "pw-exp@example.com");
  assert.equal(acct.account.password, undefined, "the stored hash never leaves the server");

  // Signing in is required.
  await assert.rejects(() => H.exportMyData({ repo, principal: null }), (e) => e.status === 401);
});

test("one caller cannot create accounts without limit", async () => {
  const repo = fresh();
  // The ceiling is set for shared networks — a campus or a mobile carrier puts many
  // people behind one address — so it is well above what one person would ever need.
  const make = (n) => H.registerAccount({ repo, body: { name: "Person " + n, email: `flood${n}@example.com`, password: "correct horse battery staple" }, ip: "203.0.113.9" });
  for (let i = 0; i < 40; i++) await make(i);
  await assert.rejects(() => make(99), (e) => e.status === 429);
  // Somebody else is unaffected.
  const other = await H.registerAccount({ repo, body: { name: "Elsewhere", email: "elsewhere@example.com", password: "correct horse battery staple" }, ip: "198.51.100.1" });
  assert.equal(other.status, 201);
});

test("when Stripe refuses, the person is told what it said", async () => {
  // Anything that is not an HttpError leaves this API as "Something went wrong on our
  // side", which tells nobody anything. Stripe's own sentence has to survive the trip.
  const { billing } = require("../src/lib/billing");
  const repo = fresh();
  await verifiedProfile(repo, "u-sfail", { handle: "h-sfail" });
  // A live secret key without its publishable twin is refused earlier, by design.
  const hadKey = process.env.STRIPE_PUBLISHABLE_KEY;
  process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_pretend";
  try {
  const refusing = billing({
    key: "sk_test_pretend",
    http: async () => ({ ok: false, status: 400, json: async () => ({ error: { message: "Invalid email address: ." } }) }),
  });
  await assert.rejects(
    () => H.billingSetup({ repo, principal: user("u-sfail"), bill: refusing }),
    (e) => {
      assert.equal(e.status, 400);
      assert.match(e.message, /Stripe wouldn't set up a billing account/);
      assert.match(e.message, /Invalid email address/);
      return true;
    }
  );

  // A card the bank turns down is the person's to fix, so it keeps its own status.
  const declining = billing({
    key: "sk_test_pretend",
    http: async () => ({ ok: false, status: 402, json: async () => ({ error: { message: "Your card was declined.", code: "card_declined" } }) }),
  });
  await assert.rejects(
    () => H.billingSetup({ repo, principal: user("u-sfail"), bill: declining }),
    (e) => e.status === 402
  );
  } finally {
    if (hadKey === undefined) delete process.env.STRIPE_PUBLISHABLE_KEY;
    else process.env.STRIPE_PUBLISHABLE_KEY = hadKey;
  }
});

test("the card form is set up the way Stripe now requires", async () => {
  // Stripe removed payment_method_types: naming methods in the request is refused, and
  // which ones are offered is a Dashboard setting. Confirming also demands a return_url
  // unless redirects are turned off — and this form confirms in place, with no page to
  // return to. Both of those are easy to regress and invisible until a real key is used,
  // so the request itself is pinned here.
  const { billing } = require("../src/lib/billing");
  const sent = [];
  const bill = billing({
    key: "sk_test_pretend",
    http: async (url, opts) => {
      sent.push({ url, body: opts.body || "" });
      return { ok: true, status: 200, json: async () => ({ id: "seti_1", client_secret: "seti_1_secret" }) };
    },
  });
  await bill.startCard({ customerId: "cus_1" });
  const body = sent[0].body;
  assert.ok(!body.includes("payment_method_types"), "the parameter Stripe removed is not sent");
  assert.match(body, /automatic_payment_methods%5Benabled%5D=true/);
  assert.match(body, /automatic_payment_methods%5Ballow_redirects%5D=never/);
  assert.match(body, /usage=off_session/, "the card is charged later, not now");

  // And a customer is made without empty fields, which Stripe rejects.
  sent.length = 0;
  await bill.createPayer({ userId: "u-1", email: "", name: "" });
  assert.ok(!sent[0].body.includes("email="), "no empty email");
  assert.ok(!sent[0].body.includes("name="), "no empty name");
  assert.match(sent[0].body, /metadata%5BuserId%5D=u-1/);
});

test("a payout account is opened with a country code, not a country name", async () => {
  // The site stores "United Kingdom"; Stripe wants "GB". Passing the name through made
  // it "UNITED KINGDOM", which Stripe rejects outright — and the only place that showed
  // was a participant trying to get paid.
  const { payouts, countryCode } = require("../src/lib/payouts");
  assert.equal(countryCode("United Kingdom"), "GB");
  assert.equal(countryCode("gb"), "GB");
  assert.equal(countryCode("Brazil"), "BR");
  assert.equal(countryCode("Atlantis"), "", "an unknown country resolves to nothing rather than a guess");

  const sent = [];
  const pay = payouts({
    key: "sk_test_pretend",
    http: async (url, opts) => {
      sent.push({ url, body: opts.body || "", headers: opts.headers || {} });
      return { ok: true, status: 200, json: async () => ({ id: "acct_1" }) };
    },
  });
  await pay.createRecipient({ email: "p@example.com", country: "United Kingdom", userId: "u-1" });
  const made = JSON.parse(sent[0].body);
  assert.equal(made.identity.country, "GB");
  assert.ok(!JSON.stringify(made).includes("UNITED KINGDOM"), "the full name never reaches Stripe");

  // A country we have no code for is refused here, with something a person can act on.
  await assert.rejects(
    () => pay.createRecipient({ email: "p@example.com", country: "Atlantis", userId: "u-2" }),
    (e) => e.status === 400 && /don't have a country code/.test(e.message)
  );
});

test("a researcher's card is never published, only whether they can pay", async () => {
  // publicResearcher names what to remove and spreads the rest, so every field added to
  // a researcher record is public by default. The billing fields were added later and
  // went out with everything else.
  const repo = fresh();
  const me = await verifiedProfile(repo, "u-leak", { handle: "h-leak" });
  const raw = await repo.get("researchers", me.id);
  await repo.upsert("researchers", {
    ...raw,
    stripeCustomerId: "cus_secret123",
    cardPaymentMethodId: "pm_secret123",
    cardBrand: "visa",
    cardLast4: "4242",
    cardExpires: "12/30",
  });

  const seen = JSON.stringify((await H.publicData({ repo })).json);
  for (const secret of ["cus_secret123", "pm_secret123", "4242", "12/30"])
    assert.ok(!seen.includes(secret), `${secret} must not reach a visitor`);

  // What a visitor does get is the one fact they need.
  const mine = (await H.me({ repo, principal: user("u-leak") })).json.researcher;
  assert.equal(mine.canPay, true);
  assert.equal(mine.cardLast4, undefined);
  assert.equal(mine.stripeCustomerId, undefined);

  // And a researcher with no card says so.
  const other = await verifiedProfile(repo, "u-nocard", { handle: "h-nocard" });
  void other;
  assert.equal((await H.me({ repo, principal: user("u-nocard") })).json.researcher.canPay, false);
});

test("payout accounts are opened against the Accounts v2 API", async () => {
  // Stripe refuses v1 account creation for new integrations. v2 is not a renaming: it
  // takes JSON rather than form encoding, names the API version on every request, and
  // nests capabilities under the configuration that grants them. None of that shows up
  // until a real key is used, so the request itself is pinned here.
  const { payouts } = require("../src/lib/payouts");
  const sent = [];
  const pay = payouts({
    key: "sk_test_pretend",
    http: async (url, opts) => {
      sent.push({ url, body: opts.body || "", headers: opts.headers || {} });
      return { ok: true, status: 200, json: async () => ({ id: "acct_1", url: "https://connect.stripe.com/x" }) };
    },
  });

  await pay.createRecipient({ email: "p@example.com", name: "Pat Person", country: "United Kingdom", userId: "u-9" });
  const mk = sent[0];
  assert.match(mk.url, /\/v2\/core\/accounts$/, "v2, not v1");
  assert.equal(mk.headers["Content-Type"], "application/json");
  assert.ok(mk.headers["Stripe-Version"], "v2 requires the API version to be named");
  const body = JSON.parse(mk.body);
  // No dashboard, which is what makes requirements_collector come back as
  // "application" and lets the details be submitted from this site instead of on a
  // Stripe page. With "express" Stripe collects them and refuses both a bank token and
  // accepting its terms for somebody.
  assert.equal(body.dashboard, "none");
  assert.equal(body.defaults.responsibilities.fees_collector, "application");
  assert.equal(body.defaults.responsibilities.losses_collector, "application");
  assert.equal(body.configuration.recipient.capabilities.stripe_balance.stripe_transfers.requested, true);
  assert.equal(body.metadata.userId, "u-9");
  // The field that decides whether a participant is asked for a company number.
  assert.equal(body.identity.entity_type, "individual");
  assert.equal(body.display_name, "Pat Person");
  assert.deepEqual(body.identity.individual, { given_name: "Pat", surname: "Person" });

  await pay.onboardingLink({ accountId: "acct_1", refreshUrl: "https://x.test/r", returnUrl: "https://x.test/t" });
  const link = sent[1];
  assert.match(link.url, /\/v2\/core\/account_links$/);
  const lb = JSON.parse(link.body);
  assert.equal(lb.use_case.type, "account_onboarding");
  assert.equal(lb.use_case.account_onboarding.return_url, "https://x.test/t");
  assert.ok(!("configurations" in lb.use_case.account_onboarding), "Stripe removed this parameter; sending it fails");

  // Transfers stay on v1 — only account creation moved.
  await pay.sendReward({ accountId: "acct_1", pence: 2000, ref: "a-1" });
  assert.match(sent[2].url, /\/v1\/transfers$/);
  assert.equal(sent[2].headers["Content-Type"], "application/x-www-form-urlencoded");
});

test("a participant is onboarded as a person, never as a business", async () => {
  // Without entity_type, Stripe assumes a business and asks someone owed £20 for their
  // company structure and company number. This is the line that prevents that.
  const { payouts } = require("../src/lib/payouts");
  const sent = [];
  const pay = payouts({
    key: "sk_test_pretend",
    http: async (url, opts) => {
      sent.push(JSON.parse(opts.body || "{}"));
      return { ok: true, status: 200, json: async () => ({ id: "acct_1" }) };
    },
  });

  await pay.createRecipient({ email: "p@example.com", name: "Ada King Lovelace", country: "United Kingdom", userId: "u-1" });
  assert.equal(sent[0].identity.entity_type, "individual");
  assert.equal(sent[0].identity.business_details, undefined, "nothing about a business is sent");
  // Everything after the first word is the surname, so double surnames survive.
  assert.deepEqual(sent[0].identity.individual, { given_name: "Ada", surname: "King Lovelace" });

  // A name that will not split cleanly is left for Stripe to ask, rather than guessed:
  // a wrong legal name prefilled into an identity check is worse than a blank field.
  await pay.createRecipient({ email: "q@example.com", name: "Prince", country: "United Kingdom", userId: "u-2" });
  assert.equal(sent[1].identity.individual, undefined);
  assert.equal(sent[1].identity.entity_type, "individual", "still a person, just unnamed");
  assert.equal(sent[1].display_name, "Prince");

  // And with no name at all, the account is still opened.
  await pay.createRecipient({ email: "r@example.com", country: "United Kingdom", userId: "u-3" });
  assert.equal(sent[2].display_name, "r@example.com");
  assert.equal(sent[2].identity.entity_type, "individual");
});

test("an account opened as a business is replaced, not reused", async () => {
  // The reason a fix to account creation appeared to change nothing: the stored id was
  // reused, so a new onboarding link pointed at the same old business-typed account.
  const repo = fresh();
  await H.putParticipant({ repo, principal: user("u-redo"), body: { name: "Pat Person", email: "pat@example.com", age: 30, country: "United Kingdom" } });
  const p0 = (await repo.where("participants", "userId", "u-redo"))[0];
  await repo.upsert("participants", { ...p0, stripeAccountId: "acct_old", emailConfirmed: true, idVerified: true });

  const made = [];
  const pay = {
    async accountState({ accountId }) {
      // What Stripe says about the account opened before entity_type was set.
      return accountId === "acct_old"
        ? { id: accountId, entityType: "company", ready: false, submitted: false, needs: [], disabled: null }
        : { id: accountId, entityType: "individual", ready: false, submitted: false, needs: [], disabled: null };
    },
    async createRecipient(args) {
      made.push(args);
      return { id: "acct_new" };
    },
    async onboardingLink({ accountId }) {
      return { url: "https://connect.stripe.com/" + accountId };
    },
  };

  const out = await H.payoutSetup({ repo, principal: user("u-redo"), body: { returnUrl: "https://x.test/back" }, pay });
  assert.match(out.json.url, /acct_new$/, "onboarding points at the replacement");
  assert.equal(made.length, 1);
  assert.equal(made[0].attempt, 1, "a new idempotency key, or Stripe returns the old account");
  const after = (await repo.where("participants", "userId", "u-redo"))[0];
  assert.equal(after.stripeAccountId, "acct_new");

  // An account that is already working is left alone, whatever its type: money may
  // have moved through it.
  const p1 = (await repo.where("participants", "userId", "u-redo"))[0];
  await repo.upsert("participants", { ...p1, stripeAccountId: "acct_live" });
  made.length = 0;
  pay.accountState = async ({ accountId }) => ({ id: accountId, entityType: "company", ready: true, submitted: true, needs: [], disabled: null });
  const keep = await H.payoutSetup({ repo, principal: user("u-redo"), body: { returnUrl: "https://x.test/back" }, pay });
  assert.match(keep.json.url, /acct_live$/);
  assert.equal(made.length, 0, "nothing new is opened");
});

test("reading an account asks for its identity in the form Stripe understands", async () => {
  // include uses indexed array parameters. A comma-separated list is not rejected —
  // Stripe just returns null for the parts that were not asked for, so the account
  // looks typeless and capability-less and every check on it silently passes.
  const { payouts } = require("../src/lib/payouts");
  const seen = [];
  const pay = payouts({
    key: "sk_test_pretend",
    http: async (url) => {
      seen.push(url);
      return { ok: true, status: 200, json: async () => ({ id: "acct_1", identity: { entity_type: "individual" } }) };
    },
  });
  const state = await pay.accountState({ accountId: "acct_1" });
  assert.match(seen[0], /include%5B0%5D=identity|include\[0\]=identity/, "indexed, not comma-separated");
  assert.ok(!/include=identity,/.test(seen[0]), "the comma form returns nulls and tells you nothing");
  assert.equal(state.entityType, "individual", "which is what makes the business-account check work at all");
});

test("a withdrawal that moves no money says so, instead of claiming £0.00 is on its way", async () => {
  // payEarned swallows its failures on purpose — it runs during the researcher's stage
  // advance, where a problem at Stripe must not undo their work. The withdraw button
  // then reported that silence as success: "Withdrew £0.00 — on its way to your
  // account", which tells someone money is coming when none was sent.
  const repo = fresh();
  await verifiedProfile(repo, "u-w1");
  const study = (await run(H.createStudy, {
    repo, principal: user("u-w1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 2, rewardEach: 20 },
  })).json;
  await participant(repo, "p-w1");
  const a = (await run(H.apply, { repo, principal: user("p-w1"), body: applyBody(study.id) })).json;

  // An account Stripe calls ready, which refuses the transfer when it comes to it —
  // exactly what a sandbox account with no bank details behind it does.
  const pay = {
    async createRecipient() { return { id: "acct_sand" }; },
    async onboardingLink() { return { url: "https://connect.stripe.com/x" }; },
    async accountState() { return { id: "acct_sand", entityType: "individual", ready: true, submitted: true, needs: [], disabled: null }; },
    async sendReward() { const e = new Error("Your destination account needs to have at least one of the following capabilities enabled: transfers."); e.status = 400; throw e; },
  };

  await run(H.payoutSetup, { repo, principal: user("p-w1"), body: { returnUrl: "https://humainlabs.org/#/payouts" }, pay });
  await withCard(repo, "u-w1");
  for (let i = 0; i < 4; i++) await run(H.advanceApplication, { repo, principal: user("u-w1"), params: { id: a.id }, pay , bill: BILL });
  assert.equal((await run(H.payoutState, { repo, principal: user("p-w1"), pay })).json.owed, 20, "earned and waiting");

  const tried = await run(H.payoutSweep, { repo, principal: user("p-w1"), pay });
  assert.equal(tried.status, 502);
  assert.match(tried.json.error, /didn't go through/i);
  assert.match(tried.json.error, /capabilities enabled: transfers/, "Stripe's own reason reaches the person");
  assert.match(tried.json.error, /still yours to withdraw/, "and they are told the money is not lost");

  // The balance is untouched, so they can try again once it is sorted.
  assert.equal((await run(H.payoutState, { repo, principal: user("p-w1"), pay })).json.owed, 20);
});

test("payout setup can be started over, and the money survives it", async () => {
  // An account that cannot be finished — opened under old settings, abandoned halfway,
  // made in the wrong name — otherwise leaves the Withdraw button failing forever.
  const { stubStripe } = require("../src/lib/payouts");
  const pay = stubStripe();
  const repo = fresh();
  await verifiedProfile(repo, "u-rs");
  const study = (await run(H.createStudy, {
    repo, principal: user("u-rs"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 2, rewardEach: 20 },
  })).json;
  await participant(repo, "p-rs");
  const a = (await run(H.apply, { repo, principal: user("p-rs"), body: applyBody(study.id) })).json;
  await run(H.payoutSetup, { repo, principal: user("p-rs"), body: { returnUrl: "https://humainlabs.org/#/payouts" }, pay });
  await withCard(repo, "u-rs");
  for (let i = 0; i < 4; i++) await run(H.advanceApplication, { repo, principal: user("u-rs"), params: { id: a.id }, pay , bill: BILL });

  const before = (await repo.all("participants")).find((x) => x.userId === "p-rs");
  assert.ok(before.stripeAccountId);
  assert.equal((await run(H.payoutState, { repo, principal: user("p-rs"), pay })).json.owed, 20);

  const gone = await run(H.payoutReset, { repo, principal: user("p-rs") });
  assert.equal(gone.status, 200);
  assert.equal(gone.json.owed, 20, "the balance is reported back, so nobody thinks it went with the account");

  const after = (await repo.all("participants")).find((x) => x.userId === "p-rs");
  assert.equal(after.stripeAccountId, "", "the link to Stripe is forgotten");
  assert.equal(after.payoutAttempt, 1, "so the next account gets a key Stripe has not seen");
  assert.equal((await run(H.payoutState, { repo, principal: user("p-rs"), pay })).json.owed, 20, "and the money is still theirs");

  // Setting up again opens a different account, and the balance is still withdrawable.
  await run(H.payoutSetup, { repo, principal: user("p-rs"), body: { returnUrl: "https://humainlabs.org/#/payouts" }, pay });
  const fresh2 = (await repo.all("participants")).find((x) => x.userId === "p-rs");
  assert.notEqual(fresh2.stripeAccountId, before.stripeAccountId, "a new account, not the old one");
  assert.equal((await run(H.payoutSweep, { repo, principal: user("p-rs"), pay })).json.paid, 20);

  // With nothing set up, there is nothing to reset.
  assert.equal((await run(H.payoutReset, { repo, principal: user("p-nothing") })).status, 403);
});

test("a participant is never asked for a business website", async () => {
  // Stripe requires a web presence before it enables transfers. Left empty it asks the
  // person for their "business website" — the business question a participant kept
  // being shown and cannot sensibly answer. Reading their account back showed this was
  // the only business-shaped requirement left once entity_type was set.
  const { payouts } = require("../src/lib/payouts");
  const sent = [];
  const pay = payouts({
    key: "sk_test_pretend",
    http: async (url, opts) => {
      sent.push(JSON.parse(opts.body || "{}"));
      return { ok: true, status: 200, json: async () => ({ id: "acct_1" }) };
    },
  });

  await pay.createRecipient({ email: "p@example.com", name: "Pat Person", country: "United Kingdom", userId: "u-1", siteUrl: "https://humainlabs.org" });
  const body = sent[0];
  // defaults.profile, not identity.business_details — passing url there now fails.
  assert.equal(body.defaults.profile.business_url, "https://humainlabs.org");
  // Reading the account back after this call showed business_url stored and the
  // requirement gone, while product_description came back null — accepted and then
  // discarded, so it is not sent.
  assert.ok(!("product_description" in body.defaults.profile), "no field Stripe discards");
  assert.equal(body.identity.business_details, undefined, "nothing is claimed about a business");
  assert.equal(body.identity.entity_type, "individual");

  // Without a site to name, the description still answers what the account is for.
  await pay.createRecipient({ email: "q@example.com", name: "Sam Other", country: "United Kingdom", userId: "u-2" });
  assert.equal(sent[1].defaults.profile.business_url, undefined, "no made-up address");
});

test("the site's address is taken from the page the participant returns to", async () => {
  // So it is right on every deployment without a separate setting to keep in step.
  const repo = fresh();
  await H.putParticipant({ repo, principal: user("u-site"), body: { name: "Pat Person", email: "pat@example.com", age: 30, country: "United Kingdom" } });
  const seen = [];
  const pay = {
    async createRecipient(args) { seen.push(args); return { id: "acct_1" }; },
    async onboardingLink() { return { url: "https://connect.stripe.com/x" }; },
    async accountState() { return { id: "acct_1", entityType: "individual", ready: false, submitted: false, needs: [], disabled: null }; },
  };
  await H.payoutSetup({ repo, principal: user("u-site"), body: { returnUrl: "https://humainlabs.org/#/participant?tab=pay" }, pay });
  assert.equal(seen[0].siteUrl, "https://humainlabs.org", "the origin, not the whole page");
});

test("every field sent to Stripe for a payout account is one Stripe accepts", async () => {
  const pay = require("../src/lib/payouts");
  // The guard this exists for: Accounts v2 rejects an unrecognised field outright and
  // fails the whole request, and this sandbox cannot reach api.stripe.com to find that
  // out. A wrong name therefore used to surface only on a live deploy — the renamed
  // `business_profile.url` -> `defaults.profile.business_url` cost one such cycle.
  let sent = null;
  await pay.createRecipient({
    key: "sk_test_x",
    userId: "u1",
    email: "a@b.com",
    name: "Sasan Radan",
    country: "United Kingdom",
    siteUrl: "https://humainlabs.org",
    attempt: 1,
    http: async (_url, init) => {
      sent = JSON.parse(init.body);
      return { ok: true, status: 200, json: async () => ({ id: "acct_1" }) };
    },
  });

  const paths = pay.fieldPaths(sent);
  assert.deepEqual(pay.unknownFields(paths), [], "sending a field Stripe does not accept");
  // And the rename itself, named outright so the intent survives a refactor.
  assert.equal(sent.defaults.profile.business_url, "https://humainlabs.org");
  assert.ok(!("url" in sent.defaults.profile), "`url` is the v1 name and v2 rejects it");
});

test("the field guard notices a name Stripe has not been checked against", () => {
  const pay = require("../src/lib/payouts");
  // Proving the guard bites, rather than trusting that it would.
  assert.deepEqual(pay.unknownFields(pay.fieldPaths({ defaults: { profile: { url: "x" } } })), [
    "defaults.profile.url",
  ]);
  assert.deepEqual(pay.unknownFields(pay.fieldPaths({ metadata: { userId: "u1", anything: "ok" } })), []);
});

test("an account made before the fix is repaired, not left asking for a website", async () => {
  // The gap this closes: setting the profile answers only at creation reaches nobody who
  // already has an account, and everyone who tried payouts before the fix does. Theirs
  // was individual, so it was kept rather than replaced — and a kept account was never
  // given the answers, so the business-website question survived every correct fix.
  const { stubStripe } = require("../src/lib/payouts");
  const pay = stubStripe();
  const repo = fresh();
  await participant(repo, "p1");
  const setup = () => run(H.payoutSetup, { repo, principal: user("p1"), body: { returnUrl: "https://humainlabs.org/#/payouts" }, pay });

  assert.equal((await setup()).status, 200);
  const saved = (await repo.all("participants")).find((x) => x.userId === "p1");
  assert.ok(saved.stripeAccountId, "an account was stored");

  // Standing in for an account made by the older code: no answers on it, and onboarding
  // unfinished — which is where a real one sits while Stripe has requirements outstanding.
  assert.equal(pay.profileOf(saved.stripeAccountId), null);
  pay.markUnfinished(saved.stripeAccountId);

  // Coming back to set up payouts again repairs the account that is already there.
  assert.equal((await setup()).status, 200);
  const profile = pay.profileOf(saved.stripeAccountId);
  assert.equal(profile.business_url, "https://humainlabs.org", "the website is answered for them");
  assert.ok(!("product_description" in profile), "and nothing Stripe would silently discard");

  const after = (await repo.all("participants")).find((x) => x.userId === "p1");
  assert.equal(after.stripeAccountId, saved.stripeAccountId, "without opening a second account");
});

test("a field nobody thought about stays off a public profile", async () => {
  // The old projection named what to remove, so anything added to a researcher record
  // was public the moment it was saved — which is how a Stripe customer id, a card
  // brand and the last four digits of a card ended up on every public copy. Naming
  // what to keep makes the mistake a missing field instead of a leak.
  const { publicResearcher } = require("../src/lib/handlers");
  const out = publicResearcher({
    id: "r1", name: "Pat Person", institution: "Somewhere", handle: "pat",
    email: "pat@example.com",
    // Each of these is real and must never travel.
    userId: "u1",
    verification: { code: "123456" },
    idCheck: { session: "vs_1" },
    stripeCustomerId: "cus_1",
    cardPaymentMethodId: "pm_1",
    cardLast4: "4242",
    cardBrand: "visa",
    cardExpires: "12/30",
    alsoKnownAs: ["Pat Other"],
    // And this stands in for whatever gets added next.
    somethingAddedLater: "should not be public",
  });

  for (const leaked of [
    "userId", "verification", "idCheck", "stripeCustomerId",
    "cardPaymentMethodId", "cardLast4", "cardBrand", "cardExpires",
    "alsoKnownAs", "somethingAddedLater",
  ]) {
    assert.ok(!(leaked in out), `${leaked} must not be on a public profile`);
  }

  // What a visitor does need is still there, card details reduced to the one bit that matters.
  assert.equal(out.name, "Pat Person");
  assert.equal(out.handle, "pat");
  // Deliberately public, because a participant needs a way to reach the researcher.
  assert.equal(out.email, "pat@example.com");
  assert.equal(out.canPay, true, "whether places can be paid for, without the card");
});

test("two advances racing for the last place: one wins, one is told the study is full", async () => {
  // The bug: the places check reads the ledger and then decides, so two requests can
  // both pass it. A study with one place would start two people and charge the
  // researcher for both — a place their plan never had and never budgeted for.
  const { stubStripe } = require("../src/lib/payouts");
  const { stubBilling } = require("../src/lib/billing");
  const pay = stubStripe();
  const bill = stubBilling();
  const repo = fresh();
  const me = await verifiedProfile(repo, "u1");
  await H.billingSetup({ repo, principal: user("u1"), bill });

  // One place, two people confirmed eligible and both ready to start.
  const study = (await run(H.createStudy, {
    repo, principal: user("u1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 1, rewardEach: 20 },
  })).json;
  const apps = [];
  for (const who of ["p1", "p2"]) {
    await participant(repo, who);
    const a = (await run(H.apply, { repo, principal: user(who), body: applyBody(study.id) })).json;
    await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay, bill });
    apps.push(a);
  }

  // Both start the experiment at the same moment, neither having seen the other.
  const results = await Promise.all(
    apps.map((a) => run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay, bill }))
  );
  const won = results.filter((r) => r.status === 200);
  const lost = results.filter((r) => r.status === 409);
  assert.equal(won.length, 1, "exactly one advance may take the last place");
  assert.equal(lost.length, 1, "the other is refused");
  assert.match(lost[0].json.error, /places on this study are taken/i);

  // And the researcher is charged for one place, not two.
  const book = await repo.where("ledger", "studyId", study.id);
  assert.equal(book.filter((e) => e.kind === "held").length, 1, "one place paid for");
});

test("a place is given back when the card declines, not quietly lost", async () => {
  // Otherwise every failed attempt shrinks the study by one.
  const { stubStripe } = require("../src/lib/payouts");
  const { stubBilling } = require("../src/lib/billing");
  const pay = stubStripe();
  const bill = stubBilling();
  const repo = fresh();
  const me = await verifiedProfile(repo, "u1");
  await H.billingSetup({ repo, principal: user("u1"), bill });
  // The stub declines any payment method ending 0341.
  const owner = await repo.get("researchers", me.id);
  await repo.upsert("researchers", { ...owner, cardPaymentMethodId: "pm_stub_0341" });

  const study = (await run(H.createStudy, {
    repo, principal: user("u1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 1, rewardEach: 20 },
  })).json;
  await participant(repo, "p1");
  const a = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(study.id) })).json;
  await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay, bill });

  const declined = await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay, bill });
  assert.equal(declined.status, 402, "the card is refused");
  assert.equal((await repo.where("claims", "studyId", study.id)).length, 0, "the place is released");
});

test("withdrawing part-way through refunds the researcher and frees the place", async () => {
  // The ledger has always had a word for this — `returned` — and nothing ever wrote it,
  // so a study whose participant walked out stayed charged for them and a place short
  // for good. refundPlace was written and never called.
  const { stubStripe } = require("../src/lib/payouts");
  const { stubBilling } = require("../src/lib/billing");
  const { studyMoney } = require("../src/lib/money");
  const pay = stubStripe();
  const bill = stubBilling();
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  await H.billingSetup({ repo, principal: user("u1"), bill });

  const study = (await run(H.createStudy, {
    repo, principal: user("u1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 1, rewardEach: 20 },
  })).json;
  await participant(repo, "p1");
  const a = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(study.id) })).json;
  const money = async () => studyMoney(await repo.where("ledger", "studyId", study.id), await repo.get("studies", study.id));

  // Into the experiment: the place is taken and £24 is charged.
  await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay, bill });
  await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay, bill });
  assert.equal((await money()).spent, 24, "the place is charged");
  assert.equal((await money()).placesLeft, 0, "and the study is full");

  // They leave before finishing.
  const out = await run(H.withdrawApplication, { repo, principal: user("p1"), params: { id: a.id }, bill });
  assert.equal(out.status, 200);
  assert.equal(out.json.refunded, true, "the researcher gets the place's money back");
  assert.equal((await money()).spent, 0, "nothing is still charged for them");
  assert.equal((await money()).placesLeft, 1, "and the place can be recruited again");
  assert.equal((await repo.where("claims", "studyId", study.id)).length, 0, "the claim is released");

  // Somebody else can now take it, which is the point of giving it back.
  await participant(repo, "p2");
  const b = (await run(H.apply, { repo, principal: user("p2"), body: applyBody(study.id) })).json;
  await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: b.id }, pay, bill });
  const second = await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: b.id }, pay, bill });
  assert.equal(second.status, 200, "the freed place is usable");
  assert.equal((await money()).spent, 24, "charged once, for the person who actually took it");
});

test("withdrawing after completing takes nothing back from the participant", async () => {
  // Once a study is finished the reward is theirs. Withdrawing afterwards must not
  // claw it back, or finishing would mean nothing.
  const { stubStripe } = require("../src/lib/payouts");
  const { stubBilling } = require("../src/lib/billing");
  const { studyMoney } = require("../src/lib/money");
  const pay = stubStripe();
  const bill = stubBilling();
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  await H.billingSetup({ repo, principal: user("u1"), bill });

  const study = (await run(H.createStudy, {
    repo, principal: user("u1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 1, rewardEach: 20 },
  })).json;
  await participant(repo, "p1");
  const a = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(study.id) })).json;
  for (let i = 0; i < 4; i++) await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay, bill });

  const before = studyMoney(await repo.where("ledger", "studyId", study.id), await repo.get("studies", study.id));
  assert.equal(before.released, 20, "the reward is theirs");

  const out = await run(H.withdrawApplication, { repo, principal: user("p1"), params: { id: a.id }, bill });
  assert.equal(out.json.refunded, false, "nothing is taken back");
  const after = studyMoney(await repo.where("ledger", "studyId", study.id), await repo.get("studies", study.id));
  assert.equal(after.released, 20, "and it is still theirs");
  assert.equal(after.owing, 20, "still waiting to be withdrawn by them");
});

test("a disputed card charge is recorded and stops new places being taken", async () => {
  // Without this, a chargeback is money leaving with no sign of it here, and the
  // account that did it carries on taking places — each one a promise to pay somebody.
  const { stubStripe } = require("../src/lib/payouts");
  const { stubBilling } = require("../src/lib/billing");
  const pay = stubStripe();
  const bill = stubBilling();
  const repo = fresh();
  const me = await verifiedProfile(repo, "u1");
  await H.billingSetup({ repo, principal: user("u1"), bill });

  const study = (await run(H.createStudy, {
    repo, principal: user("u1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 4, rewardEach: 20 },
  })).json;
  const start = async (who) => {
    await participant(repo, who);
    const a = (await run(H.apply, { repo, principal: user(who), body: applyBody(study.id) })).json;
    await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay, bill });
    return run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay, bill });
  };
  assert.equal((await start("p1")).status, 200, "a place can be taken normally");

  // Stripe reports a dispute on that charge.
  const out = await H.stripeEvent({
    repo,
    event: {
      type: "charge.dispute.created",
      data: { object: { id: "dp_1", charge: "ch_1", amount: 2400, reason: "fraudulent", status: "needs_response", metadata: { researcherId: me.id, studyId: study.id, applicationId: "a1" } } },
    },
  });
  assert.equal(out.matched, true);
  assert.equal(out.open, true);
  const after = await repo.get("researchers", me.id);
  assert.equal(after.disputes.length, 1);
  assert.equal(after.disputes[0].reason, "fraudulent");

  // No more places while it is open.
  const blocked = await start("p2");
  assert.equal(blocked.status, 402);
  assert.match(blocked.json.error, /open card dispute/i);

  // Resolved, and they can carry on.
  await H.stripeEvent({
    repo,
    event: { type: "charge.dispute.closed", data: { object: { id: "dp_1", charge: "ch_1", amount: 2400, status: "won", metadata: { researcherId: me.id, studyId: study.id } } } },
  });
  assert.equal((await start("p3")).status, 200, "once closed, places can be taken again");

  // And the same event twice does not stack up duplicates.
  const dupe = { type: "charge.dispute.closed", data: { object: { id: "dp_1", charge: "ch_1", amount: 2400, status: "won", metadata: { researcherId: me.id } } } };
  await H.stripeEvent({ repo, event: dupe });
  await H.stripeEvent({ repo, event: dupe });
  assert.equal((await repo.get("researchers", me.id)).disputes.length, 1, "one dispute, not three");

  // None of it travels on a public profile.
  assert.ok(!("disputes" in H.publicResearcher(await repo.get("researchers", me.id))));
});

test("a refund made in Stripe's dashboard is reconciled here", async () => {
  // Otherwise the books disagree with Stripe silently, which is the worst way for
  // books to be wrong.
  const { stubStripe } = require("../src/lib/payouts");
  const { stubBilling } = require("../src/lib/billing");
  const { studyMoney } = require("../src/lib/money");
  const pay = stubStripe();
  const bill = stubBilling();
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  await H.billingSetup({ repo, principal: user("u1"), bill });
  const study = (await run(H.createStudy, {
    repo, principal: user("u1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 1, rewardEach: 20 },
  })).json;
  await participant(repo, "p1");
  const a = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(study.id) })).json;
  await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay, bill });
  await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay, bill });

  const money = async () => studyMoney(await repo.where("ledger", "studyId", study.id), await repo.get("studies", study.id));
  assert.equal((await money()).spent, 24);

  const event = { type: "charge.refunded", data: { object: { id: "re_1", metadata: { studyId: study.id, applicationId: a.id } } } };
  assert.equal((await H.stripeEvent({ repo, event })).matched, true);
  assert.equal((await money()).spent, 0, "the books agree with Stripe");
  assert.equal((await money()).placesLeft, 1, "and the place goes back");

  // Stripe retries events, so the same one again must change nothing.
  assert.equal((await H.stripeEvent({ repo, event })).matched, false);
  assert.equal((await money()).spent, 0);
  assert.equal((await repo.where("ledger", "studyId", study.id)).filter((e) => e.kind === "returned").length, 1);
});

test("a participant's Withdraw button works the moment Stripe says the account is ready", () => {
  // Read from whichever shape arrived. Guessing "ready" wrongly means a button that
  // fails at Stripe, so anything unrecognised reads as not ready.
  const ready = H.payoutsReadyFrom;
  assert.equal(ready({ capabilities: { transfers: "active" } }), true, "v1 active");
  assert.equal(ready({ capabilities: { transfers: "inactive" } }), false, "v1 inactive");
  assert.equal(
    ready({ configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { status: "active" } } } } } }),
    true,
    "v2 active"
  );
  assert.equal(
    ready({ configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { status: "inactive" } } } } } }),
    false,
    "v2 inactive"
  );
  assert.equal(ready({}), false, "nothing recognised is not ready");
  assert.equal(ready(null), false);
});

test("payout readiness from an account event lands on the right participant", async () => {
  const repo = fresh();
  await H.putParticipant({ repo, principal: user("u-ev"), body: { name: "Pat Person", email: "pat@example.com", age: 30, country: "United Kingdom" } });

  // An event for somebody this site has never heard of changes nothing.
  assert.equal((await H.stripeEvent({ repo, event: { type: "account.updated", data: { object: { metadata: { userId: "nobody" } } } } })).matched, false);

  const out = await H.stripeEvent({
    repo,
    event: { type: "account.updated", data: { object: { metadata: { userId: "u-ev" }, capabilities: { transfers: "active" } } } },
  });
  assert.equal(out.matched, true);
  assert.equal(out.ready, true);
  const [p] = await repo.where("participants", "userId", "u-ev");
  assert.equal(p.payoutsReady, true);
});

test("an event nothing here handles is accepted rather than retried forever", async () => {
  // Stripe sends more kinds than this endpoint subscribes to, and anything but a 200
  // makes it keep trying.
  const repo = fresh();
  assert.deepEqual(await H.stripeEvent({ repo, event: { type: "invoice.paid", data: { object: {} } } }), { handled: null });
});

test("help-page mail goes to a mailbox that will know what to do with it", async () => {
  // These two were the other way round: a general enquiry was routed to partners@ and a
  // report to info@. Both now default to info@, and REPORT_EMAIL can split them off.
  const to = H.contactTo;
  assert.equal(to("general"), "info@humainlabs.org");
  assert.equal(to("report"), "info@humainlabs.org");
  assert.ok(!/partners@/.test(to("general")), "partnerships is not the help desk");
  assert.ok(!/partners@/.test(to("report")), "nor where a concern should land");

  process.env.REPORT_EMAIL = "conduct@humainlabs.org";
  try {
    assert.equal(to("report"), "conduct@humainlabs.org", "a dedicated mailbox needs no deploy");
    assert.equal(to("general"), "info@humainlabs.org", "and does not move general mail");
  } finally {
    delete process.env.REPORT_EMAIL;
  }
});

test("no address printed on the site points at a domain that cannot receive mail", () => {
  // privacyEmail was privacy@humain.example — a reserved domain, printed on the privacy
  // policy as how to exercise a data-protection right. It could only ever bounce.
  const src = fs.readFileSync(path.join(__dirname, "../../web/src/lib/site.js"), "utf8");
  for (const bad of [".example", "example.com", "@humain.example"]) {
    assert.ok(!src.includes(bad), `site.js still contains ${bad}`);
  }
  // The registered office is now filled in, and it has to stay filled in: a UK company
  // publishes it, and an empty one on a legal page is worse than no page.
  assert.ok(!/\[Registered office address\]/.test(src), "the registered office is no longer a placeholder");
  assert.match(src, /address:\s*"[^"[\]]{8,}"/, "and it is a real address, not a blank or a marker");
  // The legal pages must carry the registered office in full; the footer's short form
  // is a different value and must not quietly become the one on the legal pages.
  assert.match(src, /address:\s*"Unit 82a James Carter Road[^"]*IP28 7DE"/, "the legal address is the complete one");
  assert.match(src, /shortAddress:\s*"[^"[\]]{4,}"/, "and the footer has its own short form");
});

test("every call the handlers make on the payout service exists on the real one", () => {
  // The stub carried updateProfile and the real wrapper did not, so the account repair
  // ran in every test and silently skipped on the one deployment that has a Stripe key.
  // A guard of the form `typeof pay.x === "function"` hides exactly this, so the two
  // shapes are compared instead of trusted.
  const { payouts, stubStripe } = require("../src/lib/payouts");
  const real = payouts({ key: "sk_test_pretend" });
  const stub = stubStripe();
  const src = fs.readFileSync(path.join(__dirname, "../src/lib/handlers.js"), "utf8");

  const called = [...new Set([...src.matchAll(/\bpay\.([a-zA-Z]+)\s*\(/g)].map((m) => m[1]))];
  assert.ok(called.length >= 4, "found the calls to check");
  for (const name of called) {
    assert.equal(typeof real[name], "function", `payouts() is missing ${name}`);
  }
  // And anything the stub answers must be answerable for real, or a test proves nothing.
  for (const name of Object.keys(stub)) {
    // Inspection helpers exist only so tests can look inside the stand-in.
    if (typeof stub[name] !== "function") continue;
    if (["profileOf", "markUnfinished", "detailsOf", "bankOf"].includes(name)) continue;
    assert.equal(typeof real[name], "function", `only the stub has ${name}`);
  }
});

test("a participant gives their payout details on this site, and never a bank number to us", async () => {
  // The whole reason the accounts carry no Stripe dashboard: the requirements collector
  // is this platform, so the questions can be asked here. Confirmed against a real
  // account — with a dashboard of "express" it comes back "stripe" and Stripe refuses
  // both a bank token and accepting its terms for somebody.
  const { stubStripe } = require("../src/lib/payouts");
  const pay = stubStripe();
  const repo = fresh();
  await H.putParticipant({ repo, principal: user("u-pd"), body: { name: "Sasan Radan", email: "sr@example.com", age: 30, country: "United Kingdom" } });
  const setup = () => run(H.payoutSetup, { repo, principal: user("u-pd"), body: { returnUrl: "https://humainlabs.org/#/participant" }, pay });
  await setup();
  const acct = (await repo.all("participants")).find((p) => p.userId === "u-pd").stripeAccountId;
  pay.markUnfinished(acct);

  const details = (over = {}) =>
    run(H.payoutDetails, {
      repo, principal: user("u-pd"), pay, ip: "203.0.113.9", userAgent: "Mozilla/5.0",
      body: { line1: "1 High Street", city: "Coventry", postcode: "CV3 5GH", day: 4, month: 7, year: 1996, agreed: true, bankToken: "btok_test_1234", ...over },
    });

  // Everything Stripe's own requirements list named is required here too.
  assert.equal((await details({ line1: "" })).status, 400);
  assert.equal((await details({ postcode: "" })).status, 400);
  assert.equal((await details({ month: 13 })).status, 400);
  assert.equal((await details({ year: 2020 })).status, 400, "this site is for adults");
  assert.equal((await details({ year: 1899 })).status, 400, "and a typo is still caught");
  // Agreement is not a formality: Stripe needs a contract with the person it pays.
  const noTick = await details({ agreed: false });
  assert.equal(noTick.status, 400);
  assert.match(noTick.json.error, /accept Stripe's terms/i);
  // And an account number arriving here would mean the page sent the wrong thing.
  const raw = await details({ bankToken: "40308312345678" });
  assert.equal(raw.status, 400);
  assert.match(raw.json.error, /didn't reach Stripe/i);
  assert.equal(pay.detailsOf(acct), null, "nothing is submitted until it all passes");

  const done = await details();
  assert.equal(done.status, 200);

  // What was sent to Stripe: the fields it asked for, the name off their own record.
  const sent = pay.detailsOf(acct);
  assert.equal(sent.given, "Sasan");
  assert.equal(sent.surname, "Radan");
  assert.deepEqual(sent.dob, { day: 4, month: 7, year: 1996 });
  assert.equal(sent.address.line1, "1 High Street");
  assert.equal(sent.address.postalCode, "CV3 5GH");
  assert.equal(sent.address.country, "GB", "the country goes as ISO, not as a person reads it");
  // The agreement carries who agreed and when, because that is what it is evidence of.
  assert.ok(sent.tos.at, "a timestamp");
  assert.equal(sent.tos.ip, "203.0.113.9");
  assert.equal(sent.tos.userAgent, "Mozilla/5.0");

  // The bank account arrives as a token and is attached to the account.
  assert.equal(pay.bankOf(acct).last4, "1234");

  // Stripe documents 1901-01-01 and 1902-01-01 as the dates of birth that verify in a
  // sandbox; any other gives a no-match. A sliding 120-year floor landed on 1906 and
  // rejected both, so a test account could never be made ready.
  assert.equal((await details({ day: 1, month: 1, year: 1901 })).status, 200, "Stripe's test dates of birth have to be usable");
  assert.equal((await details({ day: 1, month: 1, year: 1902 })).status, 200);
  assert.deepEqual(pay.detailsOf(acct).dob, { day: 1, month: 1, year: 1902 });

  // And the account is now payable, read back from Stripe rather than assumed.
  assert.equal(done.json.ready, true);
  assert.equal((await repo.all("participants")).find((p) => p.userId === "u-pd").payoutsReady, true);
});

test("the details sent to Stripe use only field names it documents", async () => {
  // Same tripwire as the account create: v2 rejects an unknown field and fails the
  // whole call, and that cannot be seen from here.
  const { payouts } = require("../src/lib/payouts");
  const sent = [];
  const pay = payouts({
    key: "sk_test_pretend",
    http: async (url, opts) => {
      sent.push({ url, body: opts.body });
      return { ok: true, status: 200, json: async () => ({ id: "acct_1" }) };
    },
  });
  await pay.submitDetails({
    accountId: "acct_1",
    given: "Sasan", surname: "Radan",
    address: { line1: "1 High Street", city: "Coventry", postalCode: "CV3 5GH", country: "GB" },
    dob: { day: 4, month: 7, year: 1996 },
    tos: { at: "2026-12-10T23:00:00.000Z", ip: "203.0.113.9", userAgent: "Mozilla/5.0" },
  });
  const body = JSON.parse(sent[0].body);
  const { fieldPaths, unknownFields } = require("../src/lib/payouts");
  assert.deepEqual(unknownFields(fieldPaths(body).filter((p) => p !== "include")), []);
  assert.equal(body.identity.entity_type, "individual");
  assert.equal(body.identity.attestations.terms_of_service.account.ip, "203.0.113.9");

  // The bank account goes to the v1 endpoint, because v2 does not carry external
  // accounts, and as a token rather than a number.
  await pay.attachBankAccount({ accountId: "acct_1", token: "btok_x" });
  assert.match(sent[1].url, /\/v1\/accounts\/acct_1\/external_accounts$/);
  assert.match(sent[1].body, /external_account=btok_x/);
});

test("every Stripe path in the payouts file names its API version", () => {
  // payouts.js talks to both v1 and v2, so unlike billing.js its base URL carries no
  // version and each path must supply one. Two paths were written without it and would
  // have 404'd in production only — the sandbox cannot reach api.stripe.com to find out.
  const src = fs.readFileSync(path.join(__dirname, "../src/lib/payouts.js"), "utf8");
  const paths = [...src.matchAll(/call\([^,]+,\s*[`"]([^`"]+)[`"]/g)].map((m) => m[1]);
  assert.ok(paths.length >= 6, `found the calls to check, got ${paths.length}`);
  for (const p of paths) {
    assert.match(p, /^\/v[12]\//, `${p} does not name an API version`);
  }
});

test("the address Stripe is given is a plain IP, whatever the host put in front of us", () => {
  // Stripe refused a real submission with "Invalid IP Address. Must be a valid IPv4 or
  // IPv6 address" — at the end of a form somebody had just filled in. What arrives is
  // rarely a bare address.
  const ip = H.clientIp;
  assert.equal(ip("1.2.3.4"), "1.2.3.4");
  assert.equal(ip("1.2.3.4:56789"), "1.2.3.4", "Azure appends the source port");
  assert.equal(ip("::ffff:127.0.0.1"), "127.0.0.1", "how Node reports an IPv4 socket");
  assert.equal(ip("203.0.113.9, 70.41.3.18, 150.172.238.178"), "203.0.113.9", "the caller is first");
  assert.equal(ip("  203.0.113.9  "), "203.0.113.9");
  assert.equal(ip("[2001:db8::1]:443"), "2001:db8::1", "bracketed IPv6 with a port");
  assert.equal(ip("2001:db8::1"), "2001:db8::1");
  assert.equal(ip("::1"), "::1");

  // Nothing usable gives nothing, rather than something Stripe will reject.
  assert.equal(ip(""), "");
  assert.equal(ip(null), "");
  assert.equal(ip("unknown"), "");
  assert.equal(ip("999.1.1.1"), "", "an octet over 255 is not an address");
  assert.equal(ip("1.2.3"), "");
});

test("a submission carries a cleaned address, not the raw header", async () => {
  const { stubStripe } = require("../src/lib/payouts");
  const pay = stubStripe();
  const repo = fresh();
  await H.putParticipant({ repo, principal: user("u-ip"), body: { name: "Pat Person", email: "pat@example.com", age: 30, country: "United Kingdom" } });
  await run(H.payoutSetup, { repo, principal: user("u-ip"), body: { returnUrl: "https://humainlabs.org/#/participant" }, pay });
  const acct = (await repo.all("participants")).find((p) => p.userId === "u-ip").stripeAccountId;
  pay.markUnfinished(acct);

  const out = await run(H.payoutDetails, {
    repo, principal: user("u-ip"), pay,
    // Exactly what Azure sends, port and all.
    ip: "51.140.1.2:50912, 10.0.0.1",
    userAgent: "Mozilla/5.0",
    body: { line1: "Flat 3", line2: "75 Rumbush Lane", city: "Solihull", postcode: "B90 1TJ", day: 23, month: 3, year: 1999, agreed: true, bankToken: "btok_test_2345" },
  });
  assert.equal(out.status, 200);
  assert.equal(pay.detailsOf(acct).tos.ip, "51.140.1.2", "no port, no proxy chain");
});

test("starting payout setup again does not jam the next withdrawal", async () => {
  // The withdrawal failed with "Keys for idempotent requests can only be used with the
  // same parameters they were first used with". The key was the application id alone,
  // so after a reset the same key was reused with a different destination — which is
  // exactly what an idempotency key is supposed to refuse.
  const { payouts } = require("../src/lib/payouts");
  const keys = [];
  const pay = payouts({
    key: "sk_test_pretend",
    http: async (_url, opts) => {
      keys.push((opts.headers || {})["Idempotency-Key"]);
      return { ok: true, status: 200, json: async () => ({ id: "tr_1", amount: 2000, created: 0 }) };
    },
  });

  const send = (accountId, attempt) => pay.sendReward({ accountId, pence: 2000, ref: "app-1", attempt });

  // The same application to the same account retries onto the same key, so a dropped
  // reply cannot pay somebody twice.
  await send("acct_old", 0);
  await send("acct_old", 0);
  assert.equal(keys[0], keys[1], "a plain retry must collapse onto the first transfer");

  // After a reset the account is new and the attempt has moved on, so it is a
  // different request and Stripe is allowed to make it.
  await send("acct_new", 1);
  assert.notEqual(keys[2], keys[0], "a new payout account is a new request");
});

test("the withdrawal carries the attempt the participant's account was opened under", async () => {
  const { stubStripe } = require("../src/lib/payouts");
  const pay = stubStripe();
  const seen = [];
  const wrapped = { ...pay, sendReward: async (a) => { seen.push(a); return pay.sendReward(a); } };
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  const study = (await run(H.createStudy, {
    repo, principal: user("u1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 1, rewardEach: 20 },
  })).json;
  await participant(repo, "p1");
  const a = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(study.id) })).json;
  await run(H.payoutSetup, { repo, principal: user("p1"), body: { returnUrl: "https://humainlabs.org/#/participant" }, pay: wrapped });
  // Start again: a new account, and the attempt moves on with it.
  await run(H.payoutReset, { repo, principal: user("p1"), pay: wrapped });
  await run(H.payoutSetup, { repo, principal: user("p1"), body: { returnUrl: "https://humainlabs.org/#/participant" }, pay: wrapped });
  await withCard(repo, "u1");
  for (let i = 0; i < 4; i++) await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay: wrapped, bill: BILL });

  const out = await run(H.payoutSweep, { repo, principal: user("p1"), pay: wrapped });
  assert.equal(out.status, 200);
  const transfer = seen[seen.length - 1];
  const saved = (await repo.all("participants")).find((p) => p.userId === "p1");
  assert.equal(transfer.attempt, saved.payoutAttempt, "the transfer names the account it is going to");
  assert.ok(transfer.attempt >= 1, "and that has moved on since the reset");
});

test("a withdrawal names the charge that funded it, so it works before the money settles", async () => {
  // The withdrawal failed with "You have insufficient available funds in your Stripe
  // account". Card money sits in the pending balance for about two days before it is
  // available, and a transfer draws on the available balance — so somebody who finished
  // a study today could not be paid today. That is production behaviour, not a test-mode
  // quirk. A transfer tied to its charge succeeds straight away and Stripe releases it
  // when that charge settles.
  const { stubStripe } = require("../src/lib/payouts");
  const { stubBilling } = require("../src/lib/billing");
  const pay = stubStripe();
  const bill = stubBilling();
  const sent = [];
  const watched = { ...pay, sendReward: async (a) => { sent.push(a); return pay.sendReward(a); } };
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  await H.billingSetup({ repo, principal: user("u1"), bill });
  const study = (await run(H.createStudy, {
    repo, principal: user("u1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 1, rewardEach: 20 },
  })).json;
  await participant(repo, "p1");
  const a = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(study.id) })).json;
  await run(H.payoutSetup, { repo, principal: user("p1"), body: { returnUrl: "https://humainlabs.org/#/participant" }, pay: watched });
  for (let i = 0; i < 4; i++) await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay: watched, bill });

  // The charge is kept on the place when it is taken.
  const held = (await repo.where("ledger", "studyId", study.id)).find((e) => e.kind === "held");
  assert.ok(held.chargeId, "the place records the charge, not only the payment");
  assert.notEqual(held.chargeId, held.paymentId, "a charge and a payment are different ids");

  const out = await run(H.payoutSweep, { repo, principal: user("p1"), pay: watched, bill });
  assert.equal(out.status, 200);
  assert.equal(sent[sent.length - 1].sourceTransaction, held.chargeId, "the transfer names its source");
});

test("a place paid for before the charge was recorded is looked up, not left stranded", async () => {
  // Otherwise every place taken before this change could only be withdrawn once the
  // money had settled — the exact wait this removes.
  const { stubStripe } = require("../src/lib/payouts");
  const { stubBilling } = require("../src/lib/billing");
  const pay = stubStripe();
  const bill = stubBilling();
  const sent = [];
  const watched = { ...pay, sendReward: async (x) => { sent.push(x); return pay.sendReward(x); } };
  const repo = fresh();
  await verifiedProfile(repo, "u1");
  await H.billingSetup({ repo, principal: user("u1"), bill });
  const study = (await run(H.createStudy, {
    repo, principal: user("u1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 1, rewardEach: 20 },
  })).json;
  await participant(repo, "p1");
  const a = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(study.id) })).json;
  await run(H.payoutSetup, { repo, principal: user("p1"), body: { returnUrl: "https://humainlabs.org/#/participant" }, pay: watched });
  for (let i = 0; i < 4; i++) await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay: watched, bill });

  // An older ledger line: the payment is there, the charge is not.
  const book = await repo.where("ledger", "studyId", study.id);
  const held = book.find((e) => e.kind === "held");
  await repo.upsert("ledger", { ...held, chargeId: "" });

  const out = await run(H.payoutSweep, { repo, principal: user("p1"), pay: watched, bill });
  assert.equal(out.status, 200);
  assert.ok(sent[sent.length - 1].sourceTransaction, "the charge was found from the payment");
  // And written back, so it is looked up once rather than on every withdrawal.
  const after = (await repo.where("ledger", "studyId", study.id)).find((e) => e.kind === "held");
  assert.ok(after.chargeId, "and kept for next time");
});

test("source_transaction is on the request Stripe receives, not just in our arguments", () => {
  // Asserting on what the stand-in was handed proves nothing about the form that goes
  // out: removing the line that sets the field left every such test still passing.
  const { payouts } = require("../src/lib/payouts");
  const bodies = [];
  const pay = payouts({
    key: "sk_test_pretend",
    http: async (_url, opts) => {
      bodies.push(opts.body);
      return { ok: true, status: 200, json: async () => ({ id: "tr_1", amount: 2000, created: 0 }) };
    },
  });
  return pay
    .sendReward({ accountId: "acct_1", pence: 2000, ref: "app-1", attempt: 0, sourceTransaction: "ch_123" })
    .then(async () => {
      assert.match(bodies[0], /source_transaction=ch_123/, "the charge has to reach Stripe");
      // And without one, the field is absent rather than empty.
      await pay.sendReward({ accountId: "acct_1", pence: 2000, ref: "app-2", attempt: 0 });
      assert.ok(!/source_transaction/.test(bodies[1]), "no empty field when there is no charge");
    });
});

test("a participant is told their money is clearing, not told to add funds with a test card", async () => {
  // Stripe's words are usually worth passing on. Not these: "insufficient available
  // funds... try adding funds using the 4000000000000077 test card" is addressed to
  // whoever built the site, and a participant reading it learns nothing they can do.
  const { stubBilling } = require("../src/lib/billing");
  const bill = stubBilling();
  const repo = fresh();
  const pay = {
    accountState: async () => ({ ready: true, submitted: true, needs: [] }),
    sendReward: async () => {
      const e = new Error("You have insufficient available funds in your Stripe account. Try adding funds directly to your available balance by creating Charges using the 4000000000000077 test card.");
      e.status = 400;
      throw e;
    },
  };
  await verifiedProfile(repo, "u1");
  await H.billingSetup({ repo, principal: user("u1"), bill });
  const study = (await run(H.createStudy, {
    repo, principal: user("u1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 1, rewardEach: 20 },
  })).json;
  await participant(repo, "p1");
  const a = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(study.id) })).json;
  const who = (await repo.all("participants")).find((x) => x.userId === "p1");
  await repo.upsert("participants", { ...who, stripeAccountId: "acct_x", payoutsReady: true });
  for (let i = 0; i < 4; i++) await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay, bill });

  const out = await run(H.payoutSweep, { repo, principal: user("p1"), pay, bill });
  assert.equal(out.status, 409);
  assert.match(out.json.error, /still clearing/i);
  assert.match(out.json.error, /couple of working days/i);
  assert.ok(!/test card|4000000000000077|Stripe account/i.test(out.json.error), "none of Stripe's advice to a developer");

  // The money is untouched either way.
  const book = await repo.where("ledger", "studyId", study.id);
  assert.equal(book.filter((e) => e.kind === "paid").length, 0, "nothing was recorded as sent");
});

test("a withdrawal refused by Stripe is really retried, not answered from its cache", async () => {
  // Stripe stores the response to an idempotency key for a day and replays it, errors
  // included. A withdrawal that failed once because the balance was short replayed that
  // same failure on every later attempt — the dashboard showed "This is a replay of a
  // previous request" — so topping the balance up changed nothing. Every attempt after
  // a definite refusal needs a key of its own.
  const { stubBilling } = require("../src/lib/billing");
  const bill = stubBilling();
  const repo = fresh();
  const keys = [];
  let balance = 0;
  const pay = {
    accountState: async () => ({ ready: true, submitted: true, needs: [] }),
    sendReward: async ({ pence, tries, attempt, ref }) => {
      keys.push(`xfer:${ref}:${attempt || 0}:${tries || 0}`);
      if (balance < pence) {
        const e = new Error("You have insufficient available funds in your Stripe account.");
        e.status = 400;
        throw e;
      }
      balance -= pence;
      return { id: "tr_1", pence, at: new Date().toISOString() };
    },
  };
  await verifiedProfile(repo, "u1");
  await H.billingSetup({ repo, principal: user("u1"), bill });
  const study = (await run(H.createStudy, {
    repo, principal: user("u1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 1, rewardEach: 20 },
  })).json;
  await participant(repo, "p1");
  const a = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(study.id) })).json;
  const who = (await repo.all("participants")).find((x) => x.userId === "p1");
  await repo.upsert("participants", { ...who, stripeAccountId: "acct_x", payoutsReady: true });
  for (let i = 0; i < 4; i++) await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay, bill });

  // Nothing in the balance: the first attempt is refused.
  assert.equal((await run(H.payoutSweep, { repo, principal: user("p1"), pay, bill })).status, 409);
  // Still nothing: refused again, and on a different key, because Stripe would
  // otherwise answer the second one from its memory of the first.
  assert.equal((await run(H.payoutSweep, { repo, principal: user("p1"), pay, bill })).status, 409);
  assert.notEqual(keys[0], keys[1], "a retry after a refusal must be a new request");

  // Money arrives, and the next attempt goes through.
  balance = 10000;
  const paid = await run(H.payoutSweep, { repo, principal: user("p1"), pay, bill });
  assert.equal(paid.status, 200, "topping up the balance has to be enough to fix it");
  assert.equal(paid.json.paid, 20, "the whole reward");
  assert.equal(paid.json.stillOwed, 0);
  assert.equal(new Set(keys).size, keys.length, "every attempt had its own key");
});

test("a withdrawal whose reply never arrived keeps its key, so it cannot pay twice", async () => {
  // The opposite case, and the reason the counter only moves on a refusal Stripe
  // actually answered: a request that timed out might have moved the money.
  const { stubBilling } = require("../src/lib/billing");
  const bill = stubBilling();
  const repo = fresh();
  const keys = [];
  const pay = {
    accountState: async () => ({ ready: true, submitted: true, needs: [] }),
    sendReward: async ({ tries, attempt, ref }) => {
      keys.push(`xfer:${ref}:${attempt || 0}:${tries || 0}`);
      // No status: the network gave up and nobody knows what Stripe did.
      throw new Error("socket hang up");
    },
  };
  await verifiedProfile(repo, "u1");
  await H.billingSetup({ repo, principal: user("u1"), bill });
  const study = (await run(H.createStudy, {
    repo, principal: user("u1"),
    body: { title: "Reading", description: "15 min", criteria: "18+", closesAt: soon(5), ...TL(), participantsWanted: 1, rewardEach: 20 },
  })).json;
  await participant(repo, "p1");
  const a = (await run(H.apply, { repo, principal: user("p1"), body: applyBody(study.id) })).json;
  const who = (await repo.all("participants")).find((x) => x.userId === "p1");
  await repo.upsert("participants", { ...who, stripeAccountId: "acct_x", payoutsReady: true });
  for (let i = 0; i < 4; i++) await run(H.advanceApplication, { repo, principal: user("u1"), params: { id: a.id }, pay, bill });

  await run(H.payoutSweep, { repo, principal: user("p1"), pay, bill });
  await run(H.payoutSweep, { repo, principal: user("p1"), pay, bill });
  assert.equal(keys[0], keys[1], "an unknown outcome has to collapse onto the first request");
});

test("one age for taking part and being paid: eighteen", async () => {
  // These were different — sixteen to apply, eighteen to withdraw — so somebody of
  // sixteen could finish a paid study and earn a reward they could never collect.
  // Money promised to a child that the platform had no way to hand over.
  const repo = fresh();
  const save = (age) => run(H.putParticipant, { repo, principal: user("u-age"), body: { name: "Pat Person", email: "pat@example.com", age, country: "United Kingdom" } });

  assert.equal((await save(16)).status, 400, "sixteen cannot be paid, so sixteen cannot take part");
  assert.equal((await save(17)).status, 400);
  assert.equal((await save(18)).status, 201, "and eighteen is accepted");

  // And the age a study filters on agrees with it, rather than quietly allowing less.
  // Read from the source of both copies, because the browser has its own and the two
  // drifting apart is how a rule ends up meaning different things on each side.
  for (const f of ["../src/lib/eligibility.js", "../../web/src/lib/eligibility.js"]) {
    const src = fs.readFileSync(path.join(__dirname, f), "utf8");
    assert.match(src, /n >= 18 && n <= 120/, `${f} still lets someone younger through`);
  }
});

test("the site and the privacy policy agree about age", () => {
  // A policy that says sixteen while the form says eighteen is the kind of thing nobody
  // notices until somebody is turned away by a rule they were never told.
  const legal = fs.readFileSync(path.join(__dirname, "../../web/src/pages/legal.jsx"), "utf8");
  assert.match(legal, /at least 18 to apply/, "the policy states the real floor");
  assert.ok(!/at least 16|under 16/.test(legal), "and nothing still says sixteen");
});
