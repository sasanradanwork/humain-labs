"use strict";
/**
 * Who a study is actually for, said in fields rather than in a sentence.
 *
 * This mirrors web/src/lib/eligibility.js, so a change here must be made there too.
 *
 * A study already describes who can take part in prose, and that stays — prose carries
 * the nuance no list ever will ("you must have driven in the last year"). What it
 * cannot do is be counted, so neither the forecast nor the apply button could act on
 * it. These few structured fields can be, and deliberately stop well short of trying
 * to express everything.
 *
 * Three answers, not two. A person who has not filled in their languages is not
 * ineligible, they are unknown — and the difference matters in both directions: the
 * researcher sees how much of the pool is simply unanswered rather than unsuitable,
 * and the participant is told what to fill in rather than turned away.
 *
 * "Prefer not to say" counts as unknown, not as a mismatch. Somebody who declines to
 * state their sex has not failed a criterion; we simply do not know, and a study that
 * screens on it cannot honestly count them either way.
 */

const EMPLOYMENT = ["In full-time work", "In part-time work", "Self-employed", "Student", "Not working", "Retired"];
const EDUCATION = [
  "No formal qualifications",
  "Secondary school",
  "College or vocational",
  "Undergraduate degree",
  "Postgraduate degree",
  "Doctorate",
];
// Sex and gender are personal data, so the list includes a way to answer without
// answering, and that answer is treated as an answer everywhere.
const SEX = ["Female", "Male", "Other", "Prefer not to say"];
const DECLINED = "Prefer not to say";
const LANGUAGES = [
  "English", "Spanish", "French", "German", "Italian", "Portuguese", "Dutch", "Polish",
  "Romanian", "Greek", "Swedish", "Danish", "Norwegian", "Finnish", "Czech", "Hungarian",
  "Turkish", "Russian", "Ukrainian", "Arabic", "Hebrew", "Hindi", "Urdu", "Punjabi",
  "Bengali", "Tamil", "Mandarin", "Cantonese", "Japanese", "Korean", "Vietnamese",
  "Thai", "Indonesian", "Malay", "Swahili", "Yoruba", "Igbo", "Hausa", "Amharic", "Zulu",
];

// Every constraint a study can set, and how each is read.
// one: the participant holds a single value, and the study lists what it accepts.
// many: the participant holds a list, and any overlap with the study's list will do.
const RULES = [
  { key: "countries", on: "country", kind: "one", options: null, label: "country" },
  { key: "languages", on: "languages", kind: "many", options: LANGUAGES, label: "languages" },
  { key: "employment", on: "employment", kind: "one", options: EMPLOYMENT, label: "employment" },
  { key: "education", on: "education", kind: "one", options: EDUCATION, label: "education" },
  { key: "sex", on: "sex", kind: "one", options: SEX, label: "sex" },
];

const list = (v, allowed) => {
  const out = [];
  // One answer arrives as a bare value, several arrive as a list. Both are a list.
  for (const x of Array.isArray(v) ? v : v ? [v] : []) {
    const s = String(x || "").trim();
    if (!s || out.includes(s)) continue;
    if (allowed && !allowed.includes(s)) continue;
    out.push(s);
  }
  return out;
};

const age = (v) => {
  const n = Math.floor(Number(v));
  // Eighteen is the floor everywhere: a reward cannot be paid to anyone younger,
  // because Stripe will not send money to someone it cannot verify.
  return Number.isFinite(n) && n >= 18 && n <= 120 ? n : null;
};

/**
 * A study's criteria, cleaned. Anything left empty means the study does not screen on
 * it — which is the common case, and must never be read as "nobody qualifies".
 */
function normalizeEligibility(raw, countryNames) {
  const b = raw || {};
  let min = age(b.ageMin);
  let max = age(b.ageMax);
  // A range the wrong way round is a slip, not a study nobody can join.
  if (min !== null && max !== null && min > max) [min, max] = [max, min];
  const out = { ageMin: min, ageMax: max };
  for (const r of RULES) out[r.key] = list(b[r.key], r.key === "countries" ? countryNames : r.options);
  return out;
}

/** True when the study screens on nothing, so everybody qualifies. */
function screensOnNothing(e) {
  if (!e) return true;
  if (e.ageMin !== null && e.ageMin !== undefined) return false;
  if (e.ageMax !== null && e.ageMax !== undefined) return false;
  return RULES.every((r) => !(e[r.key] || []).length);
}

/**
 * How one person stands against one study's criteria.
 *
 * @returns {{ verdict: "yes"|"no"|"unknown", why: string|null, on: string|null }}
 *   why is written for the participant to read, because they are the one who has to
 *   act on it — either by correcting a stale profile or by finding another study.
 */
function matchParticipant(person, eligibility) {
  const p = person || {};
  const e = eligibility || {};
  if (screensOnNothing(e)) return { verdict: "yes", why: null, on: null };

  const years = age(p.age);
  if (e.ageMin !== null && e.ageMin !== undefined && years !== null && years < e.ageMin)
    return { verdict: "no", why: `This study is for people aged ${e.ageMin} and over.`, on: "age" };
  if (e.ageMax !== null && e.ageMax !== undefined && years !== null && years > e.ageMax)
    return { verdict: "no", why: `This study is for people aged ${e.ageMax} and under.`, on: "age" };
  if ((e.ageMin !== null && e.ageMin !== undefined) || (e.ageMax !== null && e.ageMax !== undefined)) {
    if (years === null) return { verdict: "unknown", why: "This study screens on age, and yours isn't on your profile.", on: "age" };
  }

  let missing = null;
  for (const r of RULES) {
    const wants = e[r.key] || [];
    if (!wants.length) continue;
    const has = p[r.on];
    const held = r.kind === "many" ? list(has, null) : String(has || "").trim();

    // Declining to answer is an answer: we do not know, so we do not guess either way.
    const blank = r.kind === "many" ? !held.length : !held || held === DECLINED;
    if (blank) {
      missing = missing || { verdict: "unknown", why: `This study screens on ${r.label}, which isn't on your profile yet.`, on: r.on };
      continue;
    }
    const fits = r.kind === "many" ? held.some((x) => wants.includes(x)) : wants.includes(held);
    if (!fits) {
      const names = wants.length === 1 ? wants[0] : `${wants.slice(0, -1).join(", ")} or ${wants[wants.length - 1]}`;
      return {
        verdict: "no",
        why: r.kind === "many" ? `This study needs ${names}.` : `This study is for people whose ${r.label} is ${names}.`,
        on: r.on,
      };
    }
  }
  // Nothing ruled them out, but something was unanswered — so it is still not a yes.
  return missing || { verdict: "yes", why: null, on: null };
}

/** The three buckets, for a whole pool at once. */
function tally(people, eligibility) {
  const out = { yes: 0, no: 0, unknown: 0 };
  for (const p of people || []) out[matchParticipant(p, eligibility).verdict]++;
  return out;
}

module.exports = {
  EMPLOYMENT, EDUCATION, SEX, LANGUAGES, DECLINED, RULES,
  normalizeEligibility, screensOnNothing, matchParticipant, tally,
};
