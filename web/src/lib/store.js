// The store: one module-level copy of the data, with React subscribing through
// useSyncExternalStore. The backends below write into it and call notify().
import { useSyncExternalStore } from "react";
import { normCountry } from "./util.js";

// appsVersion moves whenever applications change, so the applicants table reloads.
// notifications are things waiting on an answer from the person signed in.
export const S = { researchers: [], ranked: [], baseline: null, participants: [], groups: [], groupCounts: {}, studies: [], applications: [], photos: [], accounts: [], myApps: [], notifications: [], appsVersion: 0, stats: { total: 0, byCountry: {}, byStudy: {} } };
export const AUTH = { user: null, researcher: null, participant: null, stats: null };

// A participant's own record, worked out from their applications. Mirrors participantStats on the server:
// the stars are summarised, the researchers' written comments are not shown.
export function participantStats(apps) {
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
// accounts hold the email address and password hash someone registered with.
export const COLS = ["researchers", "participants", "studies", "groups", "applications", "ledger", "photos", "accounts"];

let version = 0;
const listeners = new Set();
export function notify() {
  version += 1;
  listeners.forEach((l) => l());
}
const subscribe = (l) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const getVersion = () => version;

/** Subscribe a component to every change in the store. */
export function useStore() {
  return useSyncExternalStore(subscribe, getVersion, getVersion);
}

export function computeStats() {
  const byCountry = {};
  const byStudy = {};
  S.applications.forEach((a) => {
    byStudy[a.studyId] = (byStudy[a.studyId] || 0) + 1;
    const c = normCountry(a.country) || "Unknown";
    byCountry[c] = (byCountry[c] || 0) + 1;
  });
  const count = (list) => list.reduce((m, x) => { const c = normCountry(x.country) || "Unknown"; m[c] = (m[c] || 0) + 1; return m; }, {});
  S.stats = {
    total: S.applications.length, byCountry, byStudy,
    participants: S.participants.length, participantsByCountry: count(S.participants),
    researchers: S.researchers.length, researchersByCountry: count(S.researchers),
    openStudies: S.studies.length,
  };
}

/**
 * What is waiting for the researcher signed in to answer. Worked out from the records
 * rather than kept as a list of its own, so a notification can't outlive what it is
 * about: a supervisor who drops the entry takes the request with them. The API works the
 * same out on the server; this is the demo build's copy.
 */
export function pendingForMe() {
  const out = [...supervisionForMe(), ...newsForMe()];
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

/**
 * The preview's copy of notificationsFor on the server: applications waiting on this
 * researcher or pulled out of, and this participant's own applications moving on or
 * being turned down. Worked out from the records, never stored.
 */
function newsForMe() {
  const out = [];
  const me = AUTH.researcher;
  const p = AUTH.participant;
  const title = (id) => (S.studies.find((s) => s.id === id) || {}).title || "a study";
  if (me) {
    // One row per study, matching notificationsFor on the server.
    for (const st of S.studies.filter((x) => x.researcherId === me.id)) {
      const waiting = [], gone = [];
      for (const a of S.applications.filter((x) => x.studyId === st.id)) {
        const stage = Number.isInteger(a.stage) ? a.stage : 0;
        if (a.status === "withdrawn") {
          if (a.withdrawReason !== "eligibility" && !a.seenEnd) gone.push({ userId: a.userId, at: a.withdrawnAt || "" });
        } else if (stage === 0 && !a.seenApplied) waiting.push({ userId: a.userId, at: a.appliedAt || "" });
      }
      const study = { id: st.id, title: st.title };
      const newest = (list) => list.slice().sort((x, y) => String(y.at).localeCompare(String(x.at)))[0];
      const nameOf = (e) => (S.participants.find((x) => x.userId === e.userId) || {}).name || "Someone";
      if (waiting.length) {
        const n = newest(waiting);
        out.push({ kind: "applied", id: `applied:${st.id}`, study, count: waiting.length, who: nameOf(n), at: n.at });
      }
      if (gone.length) {
        const n = newest(gone);
        out.push({ kind: "withdrew", id: `withdrew:${st.id}`, study, count: gone.length, who: nameOf(n), at: n.at });
      }
    }
  }

  if (p) {
    for (const a of S.applications.filter((x) => x.userId === p.userId)) {
      const stage = Number.isInteger(a.stage) ? a.stage : 0;
      const seen = Number.isInteger(a.seenStage) ? a.seenStage : 0;
      const study = { id: a.studyId, title: title(a.studyId) };
      if (a.status === "withdrawn" && a.withdrawReason === "eligibility" && !a.seenEnd)
        out.push({ kind: "ineligible", id: `ineligible:${a.studyId}:${a.id}`, applicationId: a.id, study, at: a.withdrawnAt || "" });
      else if (a.status !== "withdrawn" && stage > seen)
        out.push({ kind: "stage", id: `stage:${a.studyId}:${a.id}`, applicationId: a.id, study, stage, at: (a.stageDates || {})[stage] || "" });
    }
  }
  return out;
}

function supervisionForMe() {
  const me = AUTH.researcher;
  if (!me) return [];
  return S.researchers
    .filter((r) => r.id !== me.id && (r.supervising || []).some((x) => x.researcherId === me.id && x.status === "pending"))
    .map((r) => {
      const x = (r.supervising || []).find((y) => y.researcherId === me.id);
      return {
        kind: "supervision",
        id: `supervision:${r.id}`,
        from: { id: r.id, name: r.name, institution: r.institution, handle: r.handle, publicId: r.publicId, visibility: r.visibility },
        role: x.role || "PhD student",
        at: x.askedAt || "",
      };
    })
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

/* ---------- derived reads, used all over the pages ---------- */
export const byId = (col, id) => S[col].find((x) => x.id === id);
/**
 * Which side of the site someone is on.
 *
 * An account on its way to a researcher profile counts as a researcher before the profile
 * exists. Without that, the minutes between signing up and saving the profile are spent
 * looking at a participant's menu — "Applications" — which belongs to
 * the other side of the site entirely. The intent is set when someone asks to register as a
 * researcher or opens the profile form, and is cleared when they sign out.
 */
export const INTENT_KEY = "humain.intent";
export const readIntent = () => {
  try {
    return sessionStorage.getItem(INTENT_KEY) || "";
  } catch (e) {
    return "";
  }
};
export function setIntent(v) {
  try {
    if (v) sessionStorage.setItem(INTENT_KEY, v);
    else sessionStorage.removeItem(INTENT_KEY);
  } catch (e) {}
  notify();
}
export const role = () =>
  AUTH.researcher
    ? "researcher"
    : !AUTH.user
    ? "guest"
    : // Someone who already takes part keeps their own menu until the profile exists: they
      // still have applications and details to reach, whatever they are registering for.
      readIntent() === "researcher" && !AUTH.participant
    ? "researcher"
    : "participant";
export const studyVerified = (s) => (S.researchers.length ? byId("researchers", s.researcherId)?.verified : s.researcherVerified) || null;
export const studyGroupName = (s) => (s.groupId && (byId("groups", s.groupId)?.name || s.groupName)) || "";
export const groupStudies = (g) => S.studies.filter((s) => s.groupId === g.id);
export const groupsOf = (rid) => S.groups.filter((g) => (g.members || []).some((m) => m.researcherId === rid));
export const memberResearchers = (g) => (g.members || []).map((m) => ({ ...m, r: byId("researchers", m.researcherId) })).filter((m) => m.r);
/**
 * How many research groups someone is in.
 *
 * A signed-in researcher holds the groups whole, so they can be counted here, and that
 * count includes any private group the person can see. A visitor's copy carries a member
 * count and no names, by design — so there is nothing local to count, and the figure the
 * server sent with the page is used instead. Counting the empty list would have given a
 * confident "0 research groups" for somebody plainly in one, which is what this fixes.
 */
export const groupCountOf = (r) => {
  if (!r) return 0;
  const known = groupsOf(r.id).length;
  if (known) return known;
  return Number.isFinite(S.groupCounts?.[r.id]) ? S.groupCounts[r.id] : 0;
};
export const applied = (studyId) => S.myApps.some((a) => a.studyId === studyId);
export const appCount = (studyId) => S.stats.byStudy[studyId] || 0;
export const canEditGroup = (g) => {
  const rid = AUTH.researcher?.id;
  return !!rid && (g.ownerId === rid || (g.members || []).some((m) => m.researcherId === rid && m.canEdit));
};
