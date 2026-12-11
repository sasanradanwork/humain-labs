// Three interchangeable backends, picked automatically at startup:
//  - Azure: the /api functions in this project (Static Web Apps + Cosmos DB)
//  - Claude: the shared database a published claude.ai artifact provides
//  - Local: this browser's storage, with demo content (for opening the file on its own)
// The Azure API enforces the rules on the server; the other two check them here.
import { AUTH, COLS, S, computeStats, notify, participantStats, pendingForMe, setIntent } from "./store.js";
import { FREE_MAIL, UserError, newGroupId, newResearcherId, today, uid } from "./util.js";
import { cleanDoi, lookupDoi as clientLookupDoi } from "./doi.js";
import { listsAuthor, wrongAuthorMessage, writingNames } from "./authors.js";
import { checkPassword, hashPassword, passwordMatches } from "./password.js";
import { harvardAuthors } from "./harvard.js";
import { COUNTRY_NAMES } from "./lists.js";
import { isCover } from "./covers.js";
import { forecast } from "./forecast.js";
import { matchParticipant, normalizeEligibility } from "./eligibility.js";
import { PLATFORM_FEE_RATE, entry, feeBreakdown, gbp, pence, studyMoney } from "./money.js";
import DEMO from "../data/seed.json";
import { freshen } from "./freshen.js";

let onToast = () => {};
export const setToaster = (fn) => (onToast = fn);

/**
 * Supervision rows for a profile being saved. Mirrors supervisionList on the server:
 * supervision is a claim about somebody else, so someone newly added is asked rather than
 * listed, and the answer they gave last time is carried over untouched.
 */
export const supervisionAgreed = (s) => !s.status || s.status === "accepted";
function supervisionRows(next, before) {
  const had = new Map((before || []).map((s) => [s.researcherId, s]));
  const seen = new Set();
  return (next || [])
    .filter((s) => s && s.researcherId && !seen.has(s.researcherId) && seen.add(s.researcherId))
    .map((s) => {
      const old = had.get(s.researcherId);
      return {
        researcherId: s.researcherId,
        role: s.role || "PhD student",
        status: old ? old.status || "accepted" : "pending",
        askedAt: old ? old.askedAt || today() : today(),
        ...(old && old.answeredAt ? { answeredAt: old.answeredAt } : {}),
      };
    });
}

// Publications are entered as a list of author names; the saved string is the Harvard form.
const withHarvard = (g) => ({
  ...g,
  publications: (g.publications || []).map((p) => ({ ...p, authors: harvardAuthors((p.authorNames || []).map((n) => n.trim()).filter(Boolean)) })),
});
// Ratings are averaged per participant across all their studies, as the server does.
const participantKey = (a) => a.userId || String(a.email || "").toLowerCase();
function ratingSummaries(apps) {
  const totals = new Map();
  for (const a of apps) {
    if (!a.rating || a.status === "withdrawn") continue;
    const k = participantKey(a);
    const t = totals.get(k) || { count: 0, sum: 0 };
    t.count += 1;
    t.sum += Number(a.rating.stars) || 0;
    totals.set(k, t);
  }
  return new Map([...totals].map(([k, t]) => [k, { count: t.count, average: Math.round((t.sum / t.count) * 10) / 10 }]));
}

function docBackend(store, kind) {
  const SESSION_KEY = "humain-labs-session";
  let session = null;
  let pendingVerify = null;
  try {
    session = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
  } catch (e) {}

  const mine = () => (session ? S.researchers.find((r) => r.userId === session.userId) || null : null);
  const myParticipant = () => (session ? S.participants.find((p) => p.userId === session.userId) || null : null);
  let pendingParticipant = null;
  /**
   * Mirrors forgetAccount on the server: once no profile of theirs is left, the stored
   * login goes too, so the address is free to register again as the deletion screens
   * promise. An account that still has the other kind of profile on it is left alone.
   */
  const forgetAccount = async () => {
    if (!session || !session.email) return;
    const id = String(session.email).toLowerCase();
    if (!S.accounts.some((a) => a.id === id)) return;
    if (mine() || myParticipant()) return;
    await store.del("accounts", id);
  };
  const needResearcher = () => {
    if (!session) throw new UserError("Sign in to do this.");
    const r = mine();
    if (!r) throw new UserError("Create your researcher profile first.");
    return r;
  };
  const canEdit = (g, rid) => !!rid && (g.ownerId === rid || (g.members || []).some((m) => m.researcherId === rid && m.canEdit));
  const ensureOwner = (members, ownerId) => {
    const list = members.map((m) => ({ ...m }));
    const i = list.findIndex((m) => m.researcherId === ownerId);
    if (i === -1) list.unshift({ researcherId: ownerId, role: "Group lead", canEdit: true });
    else list[i].canEdit = true;
    return list;
  };
  // A second lead who couldn't edit the page would be no use the day they took over.
  const withEdit = (members, rid) => (rid ? members.map((m) => (m.researcherId === rid ? { ...m, canEdit: true } : m)) : members);
  const isVisibleHere = (s) => !s.hidden && !!(S.researchers.find((r) => r.id === s.researcherId)?.verified) && (!s.closesAt || s.closesAt >= today());

  const startSession = (name, email) => {
    const addr = String(email || "").toLowerCase();
    session = { userId: "demo:" + addr, name: name || addr, email: addr };
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch (e) {}
    self.syncAuth();
    notify();
  };

  const self = {
    kind,
    async init() {
      await store.start(() => {
        computeStats();
        self.syncAuth();
        notify();
      });
      computeStats();
      self.syncAuth();
    },
    syncAuth() {
      AUTH.user = session ? { name: session.name, email: session.email, displayName: session.name } : null;
      AUTH.researcher = mine();
      AUTH.participant = myParticipant();
      S.myApps = session ? S.applications.filter((a) => a.userId === session.userId) : [];
      AUTH.stats = AUTH.participant ? participantStats(S.applications.filter((a) => a.userId === session.userId)) : null;
      S.notifications = pendingForMe();
    },
    async refreshMe() {
      self.syncAuth();
      notify();
    },
    /** Recount from the records as they stand, for pages that must not show stale totals. */
    async refreshPublic() {
      computeStats();
      self.syncAuth();
      notify();
    },
    /**
     * Registering and signing in, the same two steps the deployed site takes. The hash
     * lives in this browser's storage beside the rest of the preview data; see
     * lib/password.js for why the preview holds one at all.
     */
    async registerAccount({ name, email, password }) {
      const addr = String(email || "").trim().toLowerCase();
      const problem = checkPassword(password);
      if (problem) throw new UserError(problem);
      if (S.accounts.some((a) => a.id === addr))
        throw new UserError("There's already an account with that email address. Sign in instead — to start again with this address, sign in and close the account first — or register with a different one.");
      await store.put("accounts", { id: addr, email: addr, name: String(name || "").trim(), password: await hashPassword(password), createdAt: today() });
      startSession(name, addr);
    },
    async signInAccount({ email, password }) {
      const addr = String(email || "").trim().toLowerCase();
      const acct = S.accounts.find((a) => a.id === addr);
      // The same answer either way, so the form can't be used to find out who has registered.
      if (!acct || !(await passwordMatches(password, acct.password)))
        throw new UserError("That email address and password don't match an account.");
      startSession(acct.name, addr);
    },
    /**
     * Resetting a forgotten password. The preview has no email service, so the code is
     * handed straight back and shown on the page; the deployed site sends it instead.
     * Everything else matches: a six-digit code, half an hour to use it, five guesses, and
     * the same answer whether or not the address has an account.
     */
    /** The preview has no mail server, and hands the code back on the page instead. */
    async features() {
      return { passwords: true, email: false, codesShown: true };
    },
    /* Payouts in the preview: the shape of the real thing with nothing behind it, so
       the flow can be walked through without a payment service. */
    async billing() {
      if (!needResearcher()) throw new UserError("Only researchers have a payment card here.");
      return { billing: false, saved: false, feePercent: `${Math.round(PLATFORM_FEE_RATE * 100)}%` };
    },
    async addCard() {
      throw new UserError("Cards can't be added in the preview — a real card has to go to Stripe, and the preview has no connection to them.");
    },
    async confirmCard() {
      throw new UserError("Cards can't be added in the preview.");
    },
    async removeCard() {
      throw new UserError("Cards can't be changed in the preview.");
    },
    async exportMyData() {
      const me = session;
      if (!me) throw new UserError("Sign in to download your data.");
      return {
        exportedAt: new Date().toISOString(),
        about: "Everything the preview holds about you. The live site exports the same shape from the server.",
        account: { email: me.email, name: me.name },
        researcherProfile: mine() || null,
        participantProfile: myParticipant() || null,
        applications: S.applications.filter((a) => a.userId === me.userId),
        studies: mine() ? S.studies.filter((s) => s.researcherId === mine().id) : [],
      };
    },
    async payouts() {
      const me = myParticipant();
      if (!me) throw new UserError("Set up your participant details before arranging payouts.");
      let owed = 0;
      for (const a of S.applications.filter((a) => a.userId === me.userId))
        for (const e of S.ledger.filter((e) => e.applicationId === a.id))
          owed += e.kind === "released" ? e.reward : e.kind === "paid" ? -e.reward : 0;
      return { hasAccount: !!me.stripeAccountId, ready: !!me.payoutsReady, submitted: !!me.stripeAccountId, needs: [], owed: owed / 100, available: true, preview: true, publishableKey: "", name: me.name || "", country: "GB" };
    },
    async setupPayouts() {
      const me = myParticipant();
      if (!me) throw new UserError("Set up your participant details before arranging payouts.");
      await store.put("participants", { ...me, stripeAccountId: me.stripeAccountId || uid(), payoutsReady: true });
      return { url: "", preview: true };
    },
    // The preview has no Stripe to embed, so the page keeps its own panel.
    async payoutSession() {
      return { clientSecret: "", embedded: false, preview: true };
    },
    // No Stripe in the preview, so saying it worked is the honest answer: there is
    // nothing to submit to and nothing is really being paid.
    async savePayoutDetails() {
      const me = myParticipant();
      if (!me) throw new UserError("Set up your participant details before arranging payouts.");
      await store.put("participants", { ...me, payoutsReady: true });
      await self.after();
      return { ready: true, needs: [], preview: true };
    },
    async resetPayouts() {
      const me = myParticipant();
      if (!me) throw new UserError("Sign in to change your payout details.");
      await store.put("participants", { ...me, stripeAccountId: "", payoutsReady: false });
      await self.after();
      return { reset: true };
    },
    async sweepPayouts() {
      const me = myParticipant();
      if (!me || !me.payoutsReady) throw new UserError("Set up payouts first.");
      let pence = 0;
      let sent = 0;
      for (const a of S.applications.filter((a) => a.userId === me.userId)) {
        let owed = 0;
        for (const e of S.ledger.filter((e) => e.applicationId === a.id))
          owed += e.kind === "released" ? e.reward : e.kind === "paid" ? -e.reward : 0;
        if (owed <= 0) continue;
        await store.put("ledger", { ...entry({ kind: "paid", studyId: a.studyId, applicationId: a.id, reward: owed, note: "Sent (preview, no real money moved)." }), id: uid() });
        pence += owed;
        sent++;
      }
      return { sent, paid: pence / 100, preview: true };
    },
    /** The same sums the live site does, over the preview's own data. */
    async studyForecast(b) {
      return forecast({
        want: b.participantsWanted,
        field: b.field,
        country: b.country,
        format: b.format,
        eligibility: normalizeEligibility(b.eligibility),
        participants: S.participants.map((p) => ({
          ready: !!p.emailVerified && !!p.idVerified,
          age: p.age, country: p.country, languages: p.languages,
          employment: p.employment, education: p.education, sex: p.sex,
        })),
        studies: S.studies.map((x) => ({ id: x.id, field: x.field, participantsWanted: x.participantsWanted })),
        applications: S.applications.map((a) => ({ studyId: a.studyId })),
      });
    },
    /** The preview has nowhere to send a message, so it accepts one and says so. */
    async sendContact() {
      await new Promise((r) => setTimeout(r, 450));
      return { sent: true, preview: true };
    },
    async resetStart(email) {
      const addr = String(email || "").trim().toLowerCase();
      const acct = S.accounts.find((a) => a.id === addr);
      if (!acct) return { sent: true, email: addr };
      const code = String(Math.floor(Math.random() * 1000000)).padStart(6, "0");
      await store.put("accounts", { ...acct, reset: { code, expiresAt: Date.now() + 30 * 60 * 1000, attempts: 0 } });
      return { sent: false, email: addr, devCode: code };
    },
    async resetConfirm({ email, code, password }) {
      const addr = String(email || "").trim().toLowerCase();
      const acct = S.accounts.find((a) => a.id === addr);
      const held = acct && acct.reset;
      const wrong = "That code isn't right, or it has expired. Ask for a new one.";
      if (!held || Date.now() > held.expiresAt) throw new UserError(wrong);
      if (held.attempts >= 5) throw new UserError("Too many wrong codes. Ask for a new one.");
      if (String(code || "").replace(/\s/g, "") !== held.code) {
        await store.put("accounts", { ...acct, reset: { ...held, attempts: held.attempts + 1 } });
        throw new UserError(`${wrong} ${4 - held.attempts} tries left.`);
      }
      const problem = checkPassword(password);
      if (problem) throw new UserError(problem);
      const { reset, ...rest } = acct;
      await store.put("accounts", { ...rest, password: await hashPassword(password), updatedAt: today() });
      startSession(acct.name, addr);
    },
    async changePassword({ current, password }) {
      if (!session) throw new UserError("Sign in to do this.");
      const acct = S.accounts.find((a) => a.id === String(session.email || "").toLowerCase());
      if (!acct) throw new UserError("This account doesn't have a password to change.");
      if (!(await passwordMatches(current, acct.password))) throw new UserError("That isn't your current password.");
      const problem = checkPassword(password);
      if (problem) throw new UserError(problem);
      await store.put("accounts", { ...acct, password: await hashPassword(password), updatedAt: today() });
    },
    /** @param to optional hash to land on, for sign-outs that shouldn't stay put. */
    signOut(to) {
      session = null;
      setIntent("");
      try {
        localStorage.removeItem(SESSION_KEY);
      } catch (e) {}
      self.syncAuth();
      notify();
      if (to) location.hash = to;
    },
    async saveProfile(p) {
      if (!session) throw new UserError("Sign in to do this.");
      const existing = mine();
      if (S.researchers.some((r) => r.handle === p.handle && (!existing || r.id !== existing.id)))
        throw new UserError(`@${p.handle} is already taken. Choose another handle.`);
      const doc = { ...(existing || {}), ...p, id: existing?.id || uid(), publicId: existing?.publicId || newResearcherId(), userId: session.userId, createdAt: existing?.createdAt || today(), updatedAt: today() };
      // Mirrors supervisionList on the server: the answer belongs to the person being
      // named, so re-saving the profile carries it over rather than reading it from the
      // form, and anyone newly added is only asked.
      doc.supervising = supervisionRows(p.supervising, existing?.supervising);
      // Verification vouches for one institution, so it lapses if the institution changes.
      if (existing?.verified && existing.institution !== p.institution) delete doc.verified;
      await store.put("researchers", doc);
      if (existing)
        for (const s of S.studies.filter((s) => s.researcherId === doc.id))
          await store.put("studies", { ...s, researcherName: doc.name, researcherEmail: doc.email, institution: doc.institution });
      return doc;
    },
    // Mirrors endorseResearcher on the server: verified researchers only, never yourself,
    // one endorsement per pair per year, and endorsing again takes it back.
    // No API in the demo build, so the browser asks Crossref itself.
    async lookupDoi(doi) {
      const row = await clientLookupDoi(doi);
      // The same check the server runs: a publication list is a claim about who did the
      // work, so a paper has to carry one of the names this profile publishes under.
      const me = mine();
      if (me) {
        const names = writingNames(me);
        if (names.length && (row.authorNames || []).length && !listsAuthor(names, row.authorNames))
          throw new UserError(wrongAuthorMessage(me.name, row.authorNames));
      }
      return row;
    },
    async endorse(researcherId, year) {
      const me = needResearcher();
      if (!me.verified) throw new UserError("Verify your institution email before endorsing another researcher.");
      const target = S.researchers.find((r) => r.id === researcherId);
      if (!target) throw new UserError("That researcher isn't listed any more.");
      if (target.id === me.id) throw new UserError("You can't endorse yourself.");
      const thisYear = new Date().getFullYear();
      if (!(year === thisYear || year === thisYear - 1)) throw new UserError("You can only endorse work from this year or last year.");
      const endorsements = { ...(target.endorsements || {}) };
      const forYear = { ...(endorsements[String(year)] || {}) };
      if (forYear[me.id]) delete forYear[me.id];
      else forYear[me.id] = today();
      endorsements[String(year)] = forYear;
      const doc = { ...target, endorsements };
      await store.put("researchers", doc);
      return doc;
    },
    /**
     * The supervised researcher's answer. Mirrors respondSupervision on the server: only
     * the person named can give it, and only about an entry that names them.
     */
    /**
     * Mark one piece of news as read. A withdrawal notice stands for a whole study, so
     * clearing it clears every withdrawal behind it. Applications waiting on a decision
     * are not dismissible: acting on them is what clears them.
     */
    async dismissNotification(id) {
      const [kind, studyId, appId] = String(id || "").split(":");
      if (kind === "applied") throw new UserError("An application waiting on you clears when you accept or turn it down.");
      if (!["withdrew", "stage", "ineligible"].includes(kind)) throw new UserError("There's nothing by that name to dismiss.");
      if (kind === "withdrew") {
        const study = S.studies.find((x) => x.id === studyId);
        if (!study) throw new UserError("There's nothing by that name to dismiss.");
        const me = mine();
        if (!me || study.researcherId !== me.id) throw new UserError("That notification isn't yours.");
        for (const a of S.applications.filter((a) => a.studyId === study.id && a.status === "withdrawn" && a.withdrawReason !== "eligibility" && !a.seenEnd))
          await store.put("applications", { ...a, seenEnd: true });
        await self.after();
        return;
      }
      const a = S.applications.find((x) => x.id === appId);
      if (!a) throw new UserError("There's nothing by that name to dismiss.");
      if (!session || a.userId !== session.userId) throw new UserError("That notification isn't yours.");
      if (kind === "stage") await store.put("applications", { ...a, seenStage: Number.isInteger(a.stage) ? a.stage : 0 });
      else await store.put("applications", { ...a, seenEnd: true });
      await self.after();
    },
    async answerSupervision(supervisorId, action) {
      const me = needResearcher();
      const sup = S.researchers.find((r) => r.id === supervisorId);
      if (!sup) throw new UserError("That researcher no longer has a profile.");
      const list = sup.supervising || [];
      if (!list.some((x) => x.researcherId === me.id))
        throw new UserError("That request is no longer there \u2014 they may have withdrawn it.");
      await store.put("researchers", {
        ...sup,
        supervising: list.map((x) =>
          x.researcherId === me.id ? { ...x, status: action === "accept" ? "accepted" : "declined", answeredAt: today() } : x
        ),
        updatedAt: today(),
      });
    },
    async saveGroup(g0, id) {
      const g = withHarvard(g0);
      const me = needResearcher();
      if (!me.verified || !me.idVerified) throw new UserError("Verify your institution email and identity before creating or editing research groups.");
      if (g.members.some((m) => !S.researchers.some((r) => r.id === m.researcherId)))
        throw new UserError("Every member must be a registered researcher.");
      // The second lead has to be a member, and never the lead themselves.
      const deputy = (ownerId) => {
        const d = g.deputyId || null;
        if (!d || d === ownerId) return null;
        if (!g.members.some((m) => m.researcherId === d)) throw new UserError("The second lead has to be a member of the group. Add them to the members first.");
        return d;
      };
      if (id) {
        const ex = S.groups.find((x) => x.id === id);
        if (!ex) throw new UserError("That group doesn't exist.");
        if (!canEdit(ex, me.id)) throw new UserError("Only the group's owner and members with edit access can change this page.");
        // Naming a successor is the lead's decision, not any editor's.
        const deputyId = ex.ownerId === me.id ? deputy(ex.ownerId) : ex.deputyId || null;
        const doc = { ...g, deputyId, members: withEdit(ensureOwner(g.members, ex.ownerId), deputyId), id, publicId: ex.publicId || newGroupId(), ownerId: ex.ownerId, createdAt: ex.createdAt, updatedAt: today() };
        await store.put("groups", doc);
        return doc;
      }
      const deputyId = deputy(me.id);
      const doc = { ...g, deputyId, members: withEdit(ensureOwner(g.members, me.id), deputyId), id: uid(), publicId: newGroupId(), ownerId: me.id, createdAt: today(), updatedAt: today() };
      await store.put("groups", doc);
      return doc;
    },
    async deleteGroup(id) {
      const me = needResearcher();
      const ex = S.groups.find((x) => x.id === id);
      if (!ex) return;
      if (ex.ownerId !== me.id) throw new UserError("Only the person who created the group can delete it.");
      for (const s of S.studies.filter((s) => s.groupId === id)) await store.put("studies", { ...s, groupId: "" });
      await store.del("groups", id);
    },
    async saveStudy(s, id) {
      const me = needResearcher();
      if (!me.verified || !me.idVerified) throw new UserError("Verify your institution email and identity before posting or changing a study.");
      if (!s.closesAt) throw new UserError("Closing date is required.");
      if (s.closesAt < today()) throw new UserError("Closing date can't be in the past.");
      const TL = [["eligibilityStart", "Eligibility window opens"], ["eligibilityEnd", "Eligibility window closes"], ["experimentStart", "Experiment starts"], ["experimentEnd", "Experiment ends"], ["validationEnd", "Validation complete by"], ["endDate", "Study ends on"]];
      for (const [k, label] of TL) if (!s[k]) throw new UserError(`${label} is required.`);
      for (let i = 1; i < TL.length; i++) if (s[TL[i][0]] < s[TL[i - 1][0]]) throw new UserError(`${TL[i][1]} can't be before ${TL[i - 1][1].toLowerCase()}.`);
      if (s.endDate < today()) throw new UserError("The study end date can't be in the past.");
      // A study costs what its places cost, charged as each one is taken, so there is
      // no total to supply and nothing to overspend.
      const wanted = Number(s.participantsWanted);
      const reward = Number(s.rewardEach);
      if (!Number.isInteger(wanted) || wanted < 1) throw new UserError("Participants needed must be a whole number of 1 or more.");
      if (!(reward > 0)) throw new UserError("Reward for each participant is required.");
      // Mirrors the server: one of ours or nothing at all.
      // Mirrors the server for the criteria too: cleaned to the known values.
      s = { ...s, cover: isCover(s.cover) ? String(s.cover) : "", eligibility: normalizeEligibility(s.eligibility, COUNTRY_NAMES) };
      const budget = feeBreakdown(wanted, reward).total;
      if (s.groupId && !S.groups.some((g) => g.id === s.groupId && g.members.some((m) => m.researcherId === me.id)))
        throw new UserError("You can only link a study to a group you're a member of.");
      const base = { ...s, budget, participantsWanted: wanted, rewardEach: reward, researcherId: me.id, researcherName: me.name, researcherEmail: me.email, institution: me.institution };
      if (id) {
        const ex = S.studies.find((x) => x.id === id);
        if (!ex || ex.researcherId !== me.id) throw new UserError("Only the researcher who posted this study can change it.");
        // Dates and money that participants depend on are fixed once a study is posted.
        const taken = studyMoney(S.ledger.filter((e) => e.studyId === id), ex).taken;
        if (wanted < taken)
          throw new UserError(`${taken} ${taken === 1 ? "person has" : "people have"} already started this study, so you can't set it to fewer than ${taken} ${taken === 1 ? "place" : "places"}.`);
        // The reward and the dates are promises. The places are not.
        const doc = { ...base, id, postedAt: ex.postedAt, endDate: ex.endDate, validationEnd: ex.validationEnd, rewardEach: ex.rewardEach, budget: feeBreakdown(wanted, ex.rewardEach).total };
        await store.put("studies", doc);
        return doc;
      }
      const doc = { ...base, id: uid(), postedAt: today() };
      await store.put("studies", doc);
      return doc;
    },
    async deleteStudy(id) {
      const me = needResearcher();
      const ex = S.studies.find((x) => x.id === id);
      if (!ex) return;
      if (ex.researcherId !== me.id) throw new UserError("Only the researcher who posted this study can remove it.");
      for (const a of S.applications.filter((a) => a.studyId === id)) await store.del("applications", a.id);
      await store.del("studies", id);
    },
    async rorSearch(q) {
      // Signing in is enough. Someone looking their institution up is usually part way
      // through setting the profile up for the first time, so asking for a finished
      // profile first would shut the lookup off exactly when it is needed.
      if (!session) throw new UserError("Sign in to do this.");
      let d;
      try {
        const res = await fetch(`https://api.ror.org/v2/organizations?query=${encodeURIComponent(q)}`, { headers: { Accept: "application/json" } });
        if (!res.ok) throw new Error("bad status");
        d = await res.json();
      } catch (e) {
        // The preview has no server to ask on its behalf, so when the registry can't be
        // reached it falls back to the institutions already on the site. That is a far
        // smaller list, but it keeps the lookup usable rather than dead.
        const want = String(q || "").trim().toLowerCase();
        const seen = new Map();
        for (const r of S.researchers) {
          if (!r.institution || !r.ror || !r.institution.toLowerCase().includes(want)) continue;
          if (!seen.has(r.ror)) seen.set(r.ror, { ror: r.ror, name: r.institution, country: r.country || "", city: "" });
        }
        if (!seen.size) throw new UserError("Couldn't reach the ROR registry from this preview. On the deployed site the server looks it up.");
        return [...seen.values()].slice(0, 6);
      }
      return (d.items || [])
        .slice(0, 6)
        .map((o) => {
          const names = o.names || [];
          const display = names.find((n) => (n.types || []).includes("ror_display")) || names[0] || {};
          const loc = (o.locations || [])[0] || {};
          return {
            ror: String(o.id || "").replace(/^https?:\/\/ror\.org\//, ""),
            name: display.value || "",
            country: loc.geonames_details?.country_name || "",
            city: loc.geonames_details?.name || "",
          };
        })
        .filter((x) => x.ror && x.name);
    },
    async fetchScholar(orcid) {
      const me = needResearcher();
      // The same arithmetic the server does: the figures come from the papers listed on
      // the profile, with Crossref asked only for how often each one has been cited.
      const id = String(orcid || me.orcid || "").replace(/^https?:\/\/orcid\.org\//i, "").trim();
      if (id && !/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/i.test(id)) throw new UserError("ORCID iD looks like 0000-0002-1825-0097.");
      const pubs = me.publications || [];
      if (!pubs.length) throw new UserError("Add a publication by DOI first — the figures are worked out from the papers on your profile.");

      const counts = new Map();
      try {
        const dois = [...new Set(pubs.map((p) => p.doi).filter(Boolean))];
        for (let i = 0; i < dois.length; i += 40) {
          const slice = dois.slice(i, i + 40);
          const url =
            "https://api.crossref.org/works?rows=" + slice.length +
            "&select=DOI,is-referenced-by-count&filter=" +
            slice.map((d) => `doi:${encodeURIComponent(d)}`).join(",");
          const res = await fetch(url, { headers: { Accept: "application/json" } });
          if (!res.ok) throw new Error("bad status");
          const body = await res.json();
          for (const m of (body?.message?.items) || []) {
            if (typeof m["is-referenced-by-count"] === "number") counts.set(String(m.DOI || "").toLowerCase(), m["is-referenced-by-count"]);
          }
        }
      } catch (e) {
        throw new UserError("Couldn't reach Crossref from this preview. On the deployed site the server fetches these figures.");
      }

      const at = today();
      const publications = pubs.map((p) => {
        const got = counts.get(String(p.doi || "").toLowerCase());
        return typeof got === "number" ? { ...p, citations: got, citedAt: at } : p;
      });
      const cites = publications.map((p) => (typeof p.citations === "number" ? p.citations : 0));
      const desc = [...cites].sort((x, y) => y - x);
      let h = 0;
      while (h < desc.length && desc[h] >= h + 1) h++;
      const yr = new Date().getFullYear();
      const metrics = {
        source: "Crossref",
        scope: "listed",
        works: publications.length,
        citations: cites.reduce((t, n) => t + n, 0),
        hIndex: h,
        i10: cites.filter((n) => n >= 10).length,
        recentWorks: publications.filter((p) => Number(p.year) >= yr - 2).length,
        updatedAt: at,
      };
      const doc = { ...me, ...(id ? { orcid: id.toUpperCase() } : {}), publications, metrics };
      await store.put("researchers", doc);
      return doc;
    },
    async verifyStart(email) {
      const me = needResearcher();
      email = String(email || "").trim().toLowerCase();
      const domain = email.split("@")[1] || "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError("Enter a valid email address.");
      if (FREE_MAIL.has(domain)) throw new UserError("Use your institution's email address, not a personal one like Gmail or Outlook.");
      pendingVerify = { id: me.id, email, domain, code: String(Math.floor(Math.random() * 1e6)).padStart(6, "0"), expires: Date.now() + 15 * 60 * 1000, attempts: 0 };
      return { email, devCode: pendingVerify.code };
    },
    async verifyConfirm(code) {
      const me = needResearcher();
      const v = pendingVerify;
      if (!v || v.id !== me.id) throw new UserError("Ask for a verification code first.");
      if (Date.now() > v.expires) throw new UserError("That code has expired. Ask for a new one.");
      if (v.attempts >= 5) throw new UserError("Too many wrong codes. Ask for a new one.");
      if (String(code).replace(/\s/g, "") !== v.code) {
        v.attempts++;
        throw new UserError(`That code isn't right. ${5 - v.attempts} tries left.`);
      }
      pendingVerify = null;
      const doc = { ...me, verified: { method: "institution-email", domain: v.domain, at: today() } };
      await store.put("researchers", doc);
      return doc;
    },
    async saveParticipant(p) {
      if (!session) throw new UserError("Sign in to do this.");
      if (mine()) throw new UserError("Researcher accounts don't take part in studies, so they don't need a participant profile.");
      const existing = myParticipant();
      const doc = {
        ...(existing || {}), id: existing?.id || uid(), userId: session.userId,
        name: p.name, email: p.email, age: Number(p.age), country: p.country,
        // What studies screen on. Blank means we do not know, which is not the same
        // as not qualifying.
        languages: normalizeEligibility({ languages: p.languages }).languages,
        employment: p.employment || "", education: p.education || "", sex: p.sex || "",
        createdAt: existing?.createdAt || today(), updatedAt: today(),
      };
      if (existing && existing.email.toLowerCase() !== String(p.email).toLowerCase()) delete doc.emailVerified;
      await store.put("participants", doc);
      return doc;
    },
    async sendParticipantCode() {
      const part = myParticipant();
      if (!part) throw new UserError("Set up your details first.");
      pendingParticipant = { id: part.id, email: part.email, code: String(Math.floor(Math.random() * 1e6)).padStart(6, "0"), expires: Date.now() + 15 * 60 * 1000, attempts: 0 };
      return { sent: false, email: part.email, devCode: pendingParticipant.code };
    },
    async confirmParticipantCode(code) {
      const part = myParticipant();
      const v = pendingParticipant;
      if (!part || !v || v.id !== part.id) throw new UserError("Ask for a confirmation code first.");
      if (Date.now() > v.expires) throw new UserError("That code has expired. Ask for a new one.");
      if (v.attempts >= 5) throw new UserError("Too many wrong codes. Ask for a new one.");
      if (String(code).replace(/\s/g, "") !== v.code) {
        v.attempts++;
        throw new UserError(`That code isn't right. ${5 - v.attempts} tries left.`);
      }
      pendingParticipant = null;
      await store.put("participants", { ...part, emailVerified: { email: part.email, at: today() } });
    },
    async startIdCheck() {
      if (!session) throw new UserError("Sign in to do this.");
      const r = mine();
      const who = r ? "researchers" : "participants";
      const rec = r || myParticipant();
      if (!rec) throw new UserError("Set up your details first.");
      await store.put(who, { ...rec, idVerified: { at: today(), preview: true } });
      return { verified: true, preview: true };
    },
    async deleteParticipant() {
      if (!session) throw new UserError("Sign in to do this.");
      const part = myParticipant();
      for (const a of S.applications.filter((x) => x.userId === session.userId)) await store.del("applications", a.id);
      if (part) await store.del("participants", part.id);
      await forgetAccount();
    },
    async savePhoto(dataUri) {
      const me = needResearcher();
      // The demo keeps photos beside the profiles, in the same browser storage.
      await store.put("photos", { id: me.id, dataUri, updatedAt: today() });
      await store.put("researchers", { ...me, photo: { at: today() }, updatedAt: today() });
    },
    async deletePhoto() {
      const me = needResearcher();
      await store.del("photos", me.id);
      const { photo, ...rest } = me;
      await store.put("researchers", { ...rest, updatedAt: today() });
    },
    async loadPhoto(key) {
      const r = S.researchers.find((x) => x.publicId === key || x.id === key);
      if (!r) return null;
      const doc = (S.photos || []).find((x) => x.id === r.id);
      return doc ? doc.dataUri : null;
    },
    async deleteProfile() {
      const me = needResearcher();
      // Groups with a second lead pass to them; the rest have nobody to take them on.
      const owned = S.groups.filter((g) => g.ownerId === me.id);
      const heirOf = (g) =>
        g.deputyId && g.deputyId !== me.id && (g.members || []).some((m) => m.researcherId === g.deputyId) && S.researchers.some((r) => r.id === g.deputyId)
          ? g.deputyId
          : null;
      const stuck = owned.filter((g) => !heirOf(g));
      if (stuck.length)
        throw new UserError(
          `Name a second lead for ${stuck.map((g) => `"${g.name}"`).join(", ")} so the group passes to them, or delete it first. ` +
            "Other people are members, so a group can't be left without anyone able to run it.",
        );
      for (const g of owned) {
        const heirId = heirOf(g);
        await store.put("groups", {
          ...g,
          ownerId: heirId,
          deputyId: null,
          updatedAt: today(),
          members: (g.members || [])
            .filter((m) => m.researcherId !== me.id)
            .map((m) => (m.researcherId === heirId ? { ...m, canEdit: true, role: /second lead|member/i.test(m.role || "") ? "Group lead" : m.role } : m)),
        });
      }
      for (const s of S.studies.filter((x) => x.researcherId === me.id)) {
        for (const a of S.applications.filter((x) => x.studyId === s.id)) await store.del("applications", a.id);
        await store.del("studies", s.id);
      }
      for (const g of S.groups.filter((x) => (x.members || []).some((m) => m.researcherId === me.id)))
        await store.put("groups", { ...g, members: g.members.filter((m) => m.researcherId !== me.id) });
      // What this profile said about other people goes with it, so an endorsement can't
      // keep scoring for a profile that no longer exists.
      for (const other of S.researchers) {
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
        if ((other.supervising || []).some((s) => s.researcherId === me.id))
          patch.supervising = other.supervising.filter((s) => s.researcherId !== me.id);
        if (Object.keys(patch).length) await store.put("researchers", { ...other, ...patch });
      }
      await store.del("researchers", me.id);
      await forgetAccount();
    },
    async deleteAccount() {
      if (!session) throw new UserError("Sign in to do this.");
      if (mine()) await self.deleteProfile();
      if (myParticipant()) await self.deleteParticipant();
      await forgetAccount();
    },
    async apply(a) {
      if (!session) throw new UserError("Sign in to apply.");
      if (mine()) throw new UserError("Researcher accounts can't apply to studies. Sign in with a separate participant account to take part.");
      const part = myParticipant();
      if (!part) throw new UserError("Set up your participant details first. You only do this once.");
      if (part.emailVerified?.email !== part.email) throw new UserError("Confirm your email address before you apply.");
      if (!part.idVerified) throw new UserError("Verify your identity before you apply.");
      const st = S.studies.find((x) => x.id === a.studyId);
      if (!st || !isVisibleHere(st)) throw new UserError("That study isn't open any more.");
      // The study's own criteria, read the same way the live site reads them.
      const fit = matchParticipant(part, st.eligibility);
      if (fit.verdict !== "yes") throw new UserError(fit.why);
      if (S.applications.some((x) => x.studyId === a.studyId && x.userId === session.userId)) throw new UserError("You've already applied to this study.");
      // Details come from the participant profile, so each application keeps the details it was sent with.
      const doc = {
        id: uid(), studyId: a.studyId, userId: session.userId,
        name: part.name, email: part.email, age: String(part.age), country: part.country,
        notes: String(a.notes || "").slice(0, 1000), date: today(), status: "active",
      };
      await store.put("applications", doc);
      return doc;
    },
    async withdraw(id) {
      if (!session) throw new UserError("Sign in to do this.");
      const ex = S.applications.find((x) => x.id === id && x.userId === session.userId);
      if (!ex) throw new UserError("That application doesn't exist.");
      if (ex.status === "withdrawn") throw new UserError("You've already withdrawn from this study.");
      const st = S.studies.find((x) => x.id === ex.studyId);
      if (!st?.closesAt || today() >= st.closesAt) throw new UserError("Withdrawal closes the day before this study's deadline, so it's too late to withdraw.");
      const doc = { ...ex, status: "withdrawn", withdrawnAt: today() };
      await store.put("applications", doc);
      return doc;
    },
    async rate(id, body) {
      const me = needResearcher();
      const ex = S.applications.find((x) => x.id === id);
      if (!ex) throw new UserError("That application doesn't exist.");
      const st = S.studies.find((x) => x.id === ex.studyId);
      if (!st || st.researcherId !== me.id) throw new UserError("Only the researcher running this study can rate its participants.");
      if (!st.closesAt || st.closesAt >= today()) throw new UserError("You can rate participants once the study has closed.");
      if (ex.status === "withdrawn") throw new UserError("Participants who withdrew can't be rated.");
      const stars = Number(body?.stars);
      if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new UserError("Pick a rating from 1 to 5 stars.");
      const rating = {
        stars, attended: body.attended === true ? true : body.attended === false ? false : null,
        comment: String(body.comment || "").slice(0, 1000), researcherId: me.id, ratedAt: today(),
      };
      await store.put("applications", { ...ex, rating });
      return rating;
    },
    async advance(id) {
      const me = needResearcher();
      const ex = S.applications.find((x) => x.id === id);
      if (!ex) throw new UserError("That application doesn't exist.");
      const st = S.studies.find((x) => x.id === ex.studyId);
      if (!st || st.researcherId !== me.id) throw new UserError("Only the researcher running this study can change its applicants.");
      if (ex.status === "withdrawn") throw new UserError("This participant has been withdrawn, so they can't move on.");
      const stage = Number.isInteger(ex.stage) ? ex.stage : 0;
      if (stage >= 4) throw new UserError("This participant has already completed the study.");
      const next = stage + 1;

      // The same two points the live site charges and pays at: starting the
      // experiment is the point of no return, completing is when it is earned.
      if (next === 2 || next === 4) {
        const book = S.ledger.filter((e) => e.studyId === st.id);
        const each = pence(st.rewardEach);
        if (next === 2) {
          const money = studyMoney(book, st);
          if (money.placesLeft <= 0)
            throw new UserError(`All ${money.plan.places} places on this study are taken. Raise the number of participants if you want to take on more.`);
          await store.put("ledger", {
            ...entry({ kind: "held", studyId: st.id, applicationId: ex.id, reward: each, fee: Math.round(each * PLATFORM_FEE_RATE), note: "Place taken: the experiment has started." }),
            id: uid(),
          });
        } else {
          await store.put("ledger", {
            ...entry({ kind: "released", studyId: st.id, applicationId: ex.id, reward: each, note: "The study is complete and the reward is earned." }),
            id: uid(),
          });
        }
      }

      const doc = { ...ex, stage: next, stageDates: { ...(ex.stageDates || {}), [next]: today() } };
      await store.put("applications", doc);
      return doc;
    },
    /** Where this study's money stands, for the researcher who posted it. */
    async studyMoney(id) {
      const me = needResearcher();
      const st = S.studies.find((x) => x.id === id);
      if (!st || st.researcherId !== me.id) throw new UserError("Only the researcher who posted this study can see what it has spent.");
      const book = S.ledger.filter((e) => e.studyId === id);
      return {
        ...studyMoney(book, st),
        entries: book
          .map(({ kind, reward, fee, at, note }) => ({ kind, reward, fee, at, note }))
          .sort((a, b) => String(b.at).localeCompare(String(a.at))),
      };
    },
    async reject(id) {
      const me = needResearcher();
      const ex = S.applications.find((x) => x.id === id);
      if (!ex) throw new UserError("That application doesn't exist.");
      const st = S.studies.find((x) => x.id === ex.studyId);
      if (!st || st.researcherId !== me.id) throw new UserError("Only the researcher running this study can change its applicants.");
      if (ex.status === "withdrawn") throw new UserError("This participant has already been withdrawn.");
      if ((Number.isInteger(ex.stage) ? ex.stage : 0) > 1) throw new UserError("Eligibility can only be rejected before the experiment starts.");
      const doc = { ...ex, status: "withdrawn", withdrawnAt: today(), withdrawReason: "eligibility" };
      await store.put("applications", doc);
      return doc;
    },
    async applicants(studyId) {
      const me = needResearcher();
      const s = S.studies.find((x) => x.id === studyId);
      if (!s || s.researcherId !== me.id) throw new UserError("Only the researcher running this study can see its applicants.");
      const summaries = ratingSummaries(S.applications);
      return S.applications
        .filter((a) => a.studyId === studyId)
        .map(({ userId, rating, ...a }) => ({
          ...a,
          status: a.status || "active",
          ratingSummary: summaries.get(participantKey({ userId, email: a.email })) || { count: 0, average: null },
          rating: rating && rating.researcherId === me.id ? rating : null,
        }))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    },
  };
  return self;
}

function localStore(demo) {
  const KEY = "humain-labs-data-v2";
  let changed = () => {};
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(COLS.map((c) => [c, S[c]]))));
    } catch (e) {}
  };
  return {
    async start(onChange) {
      changed = onChange;
      let data = null;
      try {
        data = JSON.parse(localStorage.getItem(KEY) || "null");
      } catch (e) {}
      // The demo content starts from today, not from the day the seed was written.
      data = data || freshen(JSON.parse(JSON.stringify(demo)));
      COLS.forEach((c) => (S[c] = data[c] || []));
    },
    async put(col, doc) {
      if (col === "applications") S.appsVersion += 1;
      const i = S[col].findIndex((d) => d.id === doc.id);
      if (i === -1) S[col] = [...S[col], doc];
      else {
        S[col] = S[col].slice();
        S[col][i] = doc;
      }
      save();
      changed();
    },
    async del(col, id) {
      S[col] = S[col].filter((d) => d.id !== id);
      save();
      changed();
    },
  };
}

function claudeStore(db) {
  const wrap = async (fn) => {
    try {
      return await fn();
    } catch (e) {
      const code = e && e.code;
      if (code === "unavailable") {
        await new Promise((r) => setTimeout(r, 400 + Math.random() * 600));
        return fn();
      }
      if (code === "invalid_argument") throw new UserError("You have view-only access to this page, so this can't be saved.");
      if (code === "quota_exceeded") throw new UserError("The database is full. Remove some old entries before adding more.");
      throw new UserError("That couldn't be saved. Try again in a moment.");
    }
  };
  return {
    start(onChange) {
      return new Promise((resolve) => {
        const seen = new Set();
        COLS.forEach((c) =>
          db.collection(c).onSnapshot(
            (snap) => {
              S[c] = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
              if (!seen.has(c)) {
                seen.add(c);
                if (seen.size === COLS.length) resolve();
              } else onChange();
              if (seen.size === COLS.length) onChange();
            },
            () => onToast("Live updates stopped. Reload the page to reconnect.")
          )
        );
      });
    },
    put: (col, doc) => {
      const body = { ...doc };
      delete body.id;
      return wrap(() => db.collection(col).doc(doc.id).set(body));
    },
    del: (col, id) => wrap(() => db.collection(col).doc(id).delete()),
  };
}

function azureBackend() {
  async function api(method, path, body) {
    let res;
    try {
      res = await fetch("/api/" + path, {
        method,
        credentials: "same-origin",
        headers: body ? { "Content-Type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
      });
    } catch (e) {
      throw new UserError("Couldn't reach the server. Check your connection and try again.");
    }
    let data = null;
    try {
      data = await res.json();
    } catch (e) {}
    if (!res.ok) {
      // A 401 with no message of ours behind it came from the host rather than the API —
      // the request never arrived. Saying "sign in to do this" on the way in to signing in
      // is the one place that message is worse than useless, so it says what happened.
      if (!data?.error && res.status === 401 && /^auth\//.test(path))
        throw new UserError("The server turned that request away before it reached us. If this keeps happening, get in touch.");
      throw new UserError(data?.error || (res.status === 401 ? "Sign in to do this." : "Something went wrong. Try again in a moment."));
    }
    return data;
  }
  const appCache = {};
  let publicStudies = [];
  let publicGroups = [];
  let publicResearchers = [];
  const self = {
    kind: "azure",
    async init() {
      await self.reload();
      await self.refreshMe();
    },
    // Everyone gets the open studies and the country counts. The directory, groups and
    // per-study numbers only load for researchers.
    async reload() {
      const d = await api("GET", "public");
      publicStudies = d.studies;
      S.studies = publicStudies;
      // Guests and participants see only public group pages and public profiles.
      // A researcher's fuller list comes from refreshMe.
      publicGroups = d.groups || [];
      publicResearchers = d.researchers || [];
      // The passport's group count, for the copies of a group that carry no members.
      S.groupCounts = d.groupCounts || {};
      // Every verified researcher's totals, for the leaderboard. Private rows carry no
      // more than a name, an institution and the scores.
      S.ranked = d.ranked || [];
      // Last month's points, so the leaderboard can show which way people have moved.
      S.baseline = d.baseline || null;
      if (!AUTH.researcher) {
        S.groups = publicGroups;
        S.researchers = publicResearchers;
      }
      S.stats = { ...(d.reach || { total: 0, byCountry: {} }), byStudy: S.stats.byStudy || {} };
      Object.keys(appCache).forEach((k) => delete appCache[k]);
      S.appsVersion += 1;
    },
    async refreshMe() {
      const d = await api("GET", "me");
      AUTH.user = d.user
        ? { name: d.user.name, email: /@/.test(d.user.name) ? d.user.name : "", provider: d.user.provider || "", displayName: d.user.displayName || "" }
        : null;
      AUTH.researcher = d.researcher;
      AUTH.participant = d.participant || null;
      AUTH.stats = d.stats || null;
      S.notifications = d.notifications || [];
      if (AUTH.researcher) {
        const n = await api("GET", "network");
        S.researchers = n.researchers;
        if (n.baseline) S.baseline = n.baseline;
        S.groups = n.groups;
        S.stats = n.stats;
        S.myApps = [];
        // The public copy of a study leaves out the budget, so a researcher's own copy is layered
        // over it: the public extras stay, and the figures only they can see come back.
        const own = new Map((n.myStudies || []).map((x) => [x.id, x]));
        const publicIds = new Set(publicStudies.map((x) => x.id));
        S.studies = [
          ...publicStudies.map((x) => (own.has(x.id) ? { ...x, ...own.get(x.id) } : x)),
          ...(n.myStudies || []).filter((x) => !publicIds.has(x.id)),
        ];
      } else {
        S.studies = publicStudies;
        // Profiles set to public, same as the public group pages beside them.
        S.researchers = publicResearchers;
        S.groups = publicGroups;
        S.myApps = AUTH.user ? await api("GET", "applications/mine").catch(() => []) : [];
      }
      notify();
    },
    /** @param to optional hash to land on, for sign-outs that shouldn't stay put. */
    /**
     * Two ways in means two ways out: a password session is a cookie this API sets, and a
     * Microsoft or GitHub session is one the hosting platform holds.
     */
    async signOut(to) {
      setIntent("");
      if (AUTH.user?.provider === "password") {
        try {
          await api("POST", "auth/signout");
        } catch (e) {}
        // A full load, exactly as signing out of Microsoft or GitHub causes. Clearing the
        // session in place would leave every cache and every mounted component holding
        // the last person's data, ready to show it to the next one.
        location.replace(location.pathname + (to || "#/"));
        location.reload();
        return;
      }
      location.href = "/.auth/logout?post_logout_redirect_uri=" + encodeURIComponent("/" + (to || location.hash));
    },
    async registerAccount({ name, email, password }) {
      await api("POST", "auth/register", { name, email, password });
      await self.init();
    },
    async signInAccount({ email, password }) {
      await api("POST", "auth/signin", { email, password });
      await self.init();
    },
    async changePassword({ current, password }) {
      await api("POST", "auth/password", { current, password });
    },
    async deleteAccount() {
      await api("DELETE", "account");
    },
    /** What this deployment can do, so a form can say so before it is filled in. */
    async features() {
      try {
        const d = await api("GET", "health");
        return d.features || {};
      } catch (e) {
        return {};
      }
    },
    async studyForecast(body) {
      return api("POST", "studies/forecast", body);
    },
    async sendContact(body) {
      return api("POST", "contact", body);
    },
    async resetStart(email) {
      return api("POST", "auth/reset", { email });
    },
    async resetConfirm({ email, code, password }) {
      await api("POST", "auth/reset/confirm", { email, code, password });
      await self.init();
    },
    async after() {
      await self.reload();
      await self.refreshMe();
    },
    /** Ask the server for the public figures again, for pages that must not show stale totals. */
    async refreshPublic() {
      await self.reload();
      notify();
    },
    async saveProfile(p) {
      const r = await api("PUT", "profile", p);
      await self.after();
      return r;
    },
    // Through the API, so the preview in the editor is the record the server will store.
    async lookupDoi(doi) {
      return api("GET", "doi?q=" + encodeURIComponent(cleanDoi(doi)));
    },
    async endorse(researcherId, year) {
      const r = await api("POST", "researchers/" + encodeURIComponent(researcherId) + "/endorse", { year });
      await self.after();
      return r;
    },
    async dismissNotification(id) {
      await api("POST", "notifications/" + encodeURIComponent(id) + "/seen");
      await self.after();
    },
    async answerSupervision(supervisorId, action) {
      await api("POST", "researchers/" + encodeURIComponent(supervisorId) + "/supervision", { action });
      await self.after();
    },
    async saveGroup(g, id) {
      const r = await api(id ? "PUT" : "POST", id ? "groups/" + encodeURIComponent(id) : "groups", g);
      await self.after();
      return r;
    },
    async deleteGroup(id) {
      await api("DELETE", "groups/" + encodeURIComponent(id));
      await self.after();
    },
    async saveStudy(s, id) {
      const r = await api(id ? "PUT" : "POST", id ? "studies/" + encodeURIComponent(id) : "studies", s);
      await self.after();
      return r;
    },
    async deleteStudy(id) {
      await api("DELETE", "studies/" + encodeURIComponent(id));
      await self.after();
    },
    async rorSearch(q) {
      return (await api("GET", "ror?q=" + encodeURIComponent(q))).results;
    },
    async fetchScholar(orcid) {
      const r = await api("POST", "profile/scholar", orcid ? { orcid } : {});
      await self.after();
      return r;
    },
    async verifyStart(email) {
      return api("POST", "verification/start", { email });
    },
    async verifyConfirm(code) {
      const r = await api("POST", "verification/confirm", { code });
      await self.after();
      return r;
    },
    async apply(a) {
      const r = await api("POST", "applications", a);
      await self.after();
      return r;
    },
    async studyMoney(id) {
      return api("GET", "studies/" + encodeURIComponent(id) + "/money");
    },
    async payouts() {
      return api("GET", "payouts");
    },
    async billing() {
      return api("GET", "billing");
    },
    /**
     * Begin saving a card. Returns the client secret the browser needs to hand the
     * card to Stripe; the form itself is put up by the page, because the card must go
     * from the person's keyboard to Stripe without passing through this site.
     *
     * The stand-in has no browser step, so it finishes here.
     */
    async addCard() {
      const r = await api("POST", "billing/card");
      if (r.stub) {
        await api("POST", "billing/card/confirm");
        await self.after();
      }
      return r;
    },
    /** Called once Stripe says the card is saved, to copy its last four digits over. */
    async confirmCard() {
      const r = await api("POST", "billing/card/confirm");
      await self.after();
      return r;
    },
    async removeCard() {
      const r = await api("DELETE", "billing/card");
      await self.after();
      return r;
    },
    async exportMyData() {
      return api("GET", "account/export");
    },
    async setupPayouts(returnUrl) {
      return api("POST", "payouts/setup", { returnUrl });
    },
    // A fresh single-use session each time Connect.js asks: they expire in minutes and
    // cannot be reused, so there is nothing worth caching here.
    async payoutSession() {
      return api("POST", "payouts/session");
    },
    async savePayoutDetails(details) {
      const r = await api("POST", "payouts/details", details);
      await self.after();
      return r;
    },
    async resetPayouts() {
      const r = await api("DELETE", "payouts/account");
      await self.after();
      return r;
    },
    async sweepPayouts() {
      return api("POST", "payouts/sweep");
    },
    async advance(id) {
      const r = await api("POST", "applications/" + encodeURIComponent(id) + "/advance");
      Object.keys(appCache).forEach((k) => delete appCache[k]);
      await self.after();
      return r;
    },
    async reject(id) {
      const r = await api("POST", "applications/" + encodeURIComponent(id) + "/reject");
      Object.keys(appCache).forEach((k) => delete appCache[k]);
      await self.after();
      return r;
    },
    async applicants(studyId) {
      return (appCache[studyId] ||= await api("GET", "studies/" + encodeURIComponent(studyId) + "/applications"));
    },
    async saveParticipant(p) {
      const r = await api("PUT", "participant", p);
      await self.after();
      return r;
    },
    async startIdCheck(returnUrl) {
      const r = await api("POST", "identity/start", { returnUrl });
      if (r.url) {
        window.location.href = r.url;
        return r;
      }
      await self.after();
      return r;
    },
    async deleteParticipant() {
      await api("DELETE", "participant");
      await self.after();
    },
    async deleteProfile() {
      await api("DELETE", "profile");
      await self.after();
    },
    async savePhoto(dataUri) {
      const r = await api("PUT", "profile/photo", { photo: dataUri });
      await self.after();
      return r;
    },
    async deletePhoto() {
      await api("DELETE", "profile/photo");
      await self.after();
    },
    async loadPhoto(key) {
      const r = await api("GET", `photos/${encodeURIComponent(key)}`);
      return r.photo;
    },
    async sendParticipantCode() {
      return api("POST", "participant/email/start");
    },
    async confirmParticipantCode(code) {
      const r = await api("POST", "participant/email/confirm", { code });
      await self.after();
      return r;
    },
    async withdraw(id) {
      const r = await api("POST", "applications/" + encodeURIComponent(id) + "/withdraw");
      await self.after();
      return r;
    },
    async rate(id, body) {
      const r = await api("PUT", "applications/" + encodeURIComponent(id) + "/rating", body);
      await self.after();
      return r;
    },
  };
  return self;
}

export async function pickBackend() {
  if (window.claude && typeof window.claude.use === "function") {
    const db = await Promise.race([window.claude.use("db").catch(() => null), new Promise((r) => setTimeout(() => r(null), 12000))]);
    if (db) return docBackend(claudeStore(db), "claude");
  }
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4000);
    const r = await fetch("/api/health", { cache: "no-store", signal: ctl.signal });
    clearTimeout(t);
    if (r.ok && (await r.json()).backend === "azure") return azureBackend();
  } catch (e) {}
  return docBackend(localStore(DEMO), "local");
}

export const fallbackBackend = () => docBackend(localStore(DEMO), "local");
