"use strict";
/**
 * The demo content, moved forward to today.
 *
 * The seed file was written on a particular day: studies closing a fortnight out, one
 * already closed, applications spread over the weeks before it. Left alone those dates go
 * stale, and a few months later every study has closed and the site looks abandoned.
 * Rather than keep editing the file by hand, every date in it is shifted by the same whole
 * number of days, so a visitor always sees the picture the seed describes.
 *
 * The shift is in whole days, so a date that was a Tuesday may land on a Thursday. Nothing
 * in the demo turns on the day of the week.
 *
 * This file is mirrored at web/src/lib/freshen.js, which a test keeps in step with it.
 */

/** The day the seed describes. Change it only when rewriting the seed's own dates. */
const ANCHOR = "2026-12-01";

const DAY = 86400000;
const DATED = /^\d{4}-\d{2}-\d{2}(T|$)/;

/** Whole days between the day the seed was written and the day it is being read. */
function shiftDays(now) {
  const d = new Date(now);
  const to = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.round((to - Date.parse(ANCHOR + "T00:00:00Z")) / DAY);
}

function moved(value, days) {
  const t = Date.parse(value.length === 10 ? value + "T00:00:00Z" : value);
  if (Number.isNaN(t)) return value;
  const out = new Date(t + days * DAY).toISOString();
  return value.length === 10 ? out.slice(0, 10) : out;
}

/** A copy of the seed with every date in it moved forward by the same number of days. */
function freshen(data, now) {
  const days = shiftDays(now === undefined ? Date.now() : now);
  if (!days) return data;
  const walk = (v) => {
    if (typeof v === "string") return DATED.test(v) ? moved(v, days) : v;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(data);
}

module.exports = { ANCHOR, shiftDays, freshen };
