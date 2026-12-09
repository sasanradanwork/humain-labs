"use strict";
const { screensOnNothing, tally } = require("./eligibility");
/**
 * What a researcher can expect to recruit, worked out before they publish.
 *
 * This mirrors web/src/lib/forecast.js, so a change here must be made there too.
 *
 * The point of it is honesty at the moment it is cheapest. A researcher who publishes
 * knowing the pool is thirty and gets thirty has had a good experience; one who
 * assumed a hundred and got thirty has been let down, with the same outcome. So this
 * reports what is actually known and says plainly when it knows nothing, rather than
 * producing a confident number out of three data points.
 *
 * It only ever counts. No participant is named, matched or listed — the researcher
 * learns how many, never who.
 *
 * What it can honestly use:
 *   - who could apply today. Applying needs a confirmed email and a verified ID, so
 *     anyone else is not a prospect however well they fit.
 *   - where those people are. Country does not gate applying, so this is a note for
 *     the researcher's judgement, not a filter — and it matters far more for a study
 *     somebody has to turn up to than one done at home.
 *   - how studies have filled before. Not how many applied against the pool at the
 *     time, which nobody recorded, but the share of the places a study asked for that
 *     it actually got. That is the question being asked anyway.
 *
 * What it must not do is dress up a guess. Below a handful of past studies there is
 * no rate worth quoting, and the caller is told so rather than handed a number.
 */

// Below this many past studies, a fill rate is noise. Say nothing instead.
const ENOUGH = 3;
// At this many studies within one field, that field is a better guide than the whole site.
const ENOUGH_IN_FIELD = 5;

/** The middle value, which a single runaway study cannot drag around. */
function median(ns) {
  if (!ns.length) return null;
  const s = [...ns].sort((a, b) => a - b);
  const half = Math.floor(s.length / 2);
  return s.length % 2 ? s[half] : (s[half - 1] + s[half]) / 2;
}

/**
 * How full past studies got, as a share of the places they asked for. Capped at 1:
 * a study that drew twice the applicants it needed still only tells us it filled.
 */
function fillRates(studies, applications, field) {
  const got = {};
  for (const a of applications || []) got[a.studyId] = (got[a.studyId] || 0) + 1;
  const pick = (list) =>
    list
      .filter((s) => Number(s.participantsWanted) > 0)
      .map((s) => Math.min(1, (got[s.id] || 0) / Number(s.participantsWanted)));

  const all = studies || [];
  const mine = all.filter((s) => s.field && field && s.field === field);
  // A researcher asking about psychology is better served by how psychology studies
  // have filled, but only once there are enough of them to mean anything.
  const useField = mine.length >= ENOUGH_IN_FIELD;
  const rates = pick(useField ? mine : all);
  if (rates.length < ENOUGH) return { rate: null, basis: rates.length, sameField: false };
  return { rate: median(rates), basis: rates.length, sameField: useField };
}

/**
 * @param want         how many participants the study is asking for
 * @param field        the study's field, used to narrow the fill history
 * @param country      the study's country
 * @param format       "Online" and the rest; decides whether distance is worth raising
 * @param eligibility  the study's own criteria, if it sets any
 * @param participants [{ country, ready, ...attributes }] — ready means they could
 *                     apply today; the attributes are whatever the study screens on
 * @param studies      [{ id, field, participantsWanted }] — studies already posted
 * @param applications [{ studyId }] — one per application, nothing else read
 */
function forecast({ want, field, country, format, eligibility, participants, studies, applications } = {}) {
  const asked = Math.max(0, Math.floor(Number(want) || 0));
  const people = (participants || []).filter((p) => p && p.ready);
  const ready = people.length;
  const here = country ? people.filter((p) => p.country === country).length : ready;

  // Against the study's own criteria, in three parts. Somebody who has not filled in
  // the attribute a study screens on is unanswered, not unsuitable — the difference
  // is what tells a researcher whether to loosen the criteria or wait for profiles
  // to fill in, and they are opposite problems.
  const screened = !screensOnNothing(eligibility);
  const parts = screened ? tally(people, eligibility) : { yes: ready, no: 0, unknown: 0 };
  const { rate, basis, sameField } = fillRates(studies, applications, field);

  // However well a study reads, it cannot draw people who are not there — and once it
  // screens, the ones it screens out are not there either.
  const ceiling = Math.min(asked, parts.yes);
  const likely = rate === null ? null : Math.min(ceiling, Math.round(asked * rate));

  return {
    asked,
    ready,
    here,
    elsewhere: ready - here,
    screened,
    fit: parts.yes,
    unfit: parts.no,
    unanswered: parts.unknown,
    // Worth raising only when somebody has to travel to take part.
    distanceMatters: !!country && format !== "Online" && ready > here,
    fillRate: rate,
    basis,
    sameField,
    likely,
    ceiling,
    // The pool cannot cover the ask, whatever the fill rate says.
    short: asked > parts.yes,
  };
}

module.exports = { forecast, median, ENOUGH, ENOUGH_IN_FIELD };
