"use strict";
// Deciding whether a paper belongs to the person adding it.
// The web app mirrors this file in web/src/lib/authors.js, so a change here must be made there too.
//
// A publication list is a claim about who did the work, and a DOI lookup fills one in from
// a single line of typing. Without a check, the easiest thing to add to your profile is
// somebody else's paper. So the name on the profile is matched against the author list the
// registry returns before the row is offered.
//
// The match is deliberately forgiving in the ways names really vary — accents, hyphens,
// particles such as "van der", initials against full forenames, a middle name present on
// one side and not the other — and strict about the one thing that matters: the family name
// has to be there, with a first initial that agrees.

/** Strip accents, punctuation and case, so "Peña-López" and "Pena Lopez" compare equal. */
function foldName(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z\s'-]/g, " ")
    .replace(/[-']/g, " ")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
}

// Titles people put in front of their name, and the pieces that trail after it.
const TITLES = new Set(["dr", "prof", "professor", "mr", "mrs", "ms", "miss", "mx", "sir", "dame", "rev"]);
const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "phd", "dphil", "md", "msc", "ma", "bsc", "frcp", "mbe", "obe"]);
// Surname particles, which belong to the family name rather than being forenames.
const PARTICLES = new Set(["van", "von", "de", "del", "della", "der", "den", "di", "da", "dos", "du", "la", "le", "bin", "ibn", "al", "st", "mac", "mc", "ter", "ten"]);

/**
 * Split a written name into a family name and the initials in front of it. Handles both
 * ways a name arrives: "Nwosu, A. M." from a registry, and "Amara Nwosu" from a profile.
 */
function nameParts(raw) {
  const text = String(raw || "");
  let family = "";
  let rest = [];
  if (text.includes(",")) {
    const [fam, given] = text.split(",");
    family = foldName(fam);
    rest = foldName(given).split(" ").filter(Boolean);
  } else {
    const words = foldName(text).split(" ").filter((w) => w && !TITLES.has(w) && !SUFFIXES.has(w));
    if (!words.length) return { family: "", initials: [] };
    // Walk back over the particles so "van der Berg" stays one family name.
    let i = words.length - 1;
    while (i > 0 && PARTICLES.has(words[i - 1])) i--;
    family = words.slice(i).join(" ");
    rest = words.slice(0, i);
  }
  const words = family.split(" ").filter((w) => w && !TITLES.has(w) && !SUFFIXES.has(w));
  return {
    family: words.join(" "),
    initials: rest.filter((w) => !TITLES.has(w) && !SUFFIXES.has(w)).map((w) => w[0]),
  };
}

/**
 * Is `author` plausibly the same person as `person`?
 *
 * The family name must match. If both sides carry initials they must agree on the first
 * one; if either side has none — a registry entry of "Nwosu" alone, or a profile with only
 * a surname — the family name decides it.
 */
function sameAuthor(person, author) {
  const a = nameParts(person);
  const b = nameParts(author);
  if (!a.family || !b.family) return false;
  if (a.family !== b.family) {
    // One side may hold a compound family name the other writes as a forename, as in
    // "Garcia Marquez" against "Marquez". The last word deciding it is enough here.
    const aLast = a.family.split(" ").pop();
    const bLast = b.family.split(" ").pop();
    if (aLast !== bLast) return false;
  }
  if (!a.initials.length || !b.initials.length) return true;
  return a.initials[0] === b.initials[0];
}

/**
 * Every name a person publishes under: the one on the profile, plus any they have added
 * for work published before a change of name or under another spelling.
 */
const writingNames = (profile) =>
  [profile && profile.name, ...((profile && profile.alsoKnownAs) || [])].map((s) => String(s || "").trim()).filter(Boolean);

/** Does this author list include any of the person's names? */
const listsAuthor = (names, authors) =>
  (authors || []).some((a) => (Array.isArray(names) ? names : [names]).some((n) => sameAuthor(n, a)));

/**
 * The message shown when it doesn't. Naming the authors found is what makes it obvious
 * whether the DOI was mistyped or the paper simply belongs to someone else.
 */
function wrongAuthorMessage(person, authors) {
  const list = (authors || []).filter(Boolean);
  // Author names usually end in an initial and a full stop, so the sentence is closed with
  // a space rather than a second one.
  const shown = list.slice(0, 4).join("; ");
  const more = list.length > 4 ? `, and ${list.length - 4} more` : "";
  const tail = `${shown}${more}`;
  return (
    `That paper doesn't list ${person} among its authors` +
    (shown ? ` — it lists ${tail}${/[.!?]$/.test(tail) ? "" : "."} ` : ". ") +
    "You can only add your own work. If you published it under a different name, add that name under \u201cOther names you publish under\u201d and try again."
  );
}

module.exports = { foldName, nameParts, sameAuthor, writingNames, listsAuthor, wrongAuthorMessage };
