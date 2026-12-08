"use strict";
// The pictures a researcher can put on a study card.
// The web app mirrors this file in web/src/lib/covers.js, so a change here must be made there too.
//
// Not an upload. A study card is the first thing a participant sees, and an open upload
// field on a public card is a licensing problem, a moderation problem and a performance
// problem at once. A fixed set sidesteps all three: the pictures are chosen once, bundled
// with the site, and the study stores only which one — so a card cannot carry anything
// nobody has looked at.
//
// Each picture carries the words someone might actually type to find it, rather than only
// what is in the frame. Somebody running a study on remote work does not search for
// "cables"; they search for "online", "internet", "data". The tags are there to be
// generous, and the search matches any of them.

const COVERS = [
  {
    id: "network-cables",
    label: "Fibre optic network",
    tags: [
      "network", "internet", "online", "cables", "fibre", "fiber", "server", "data centre",
      "data center", "infrastructure", "computing", "cloud", "technology", "digital",
      "connection", "connectivity", "telecoms", "hardware", "systems", "engineering",
      "computer science", "information", "broadband", "web",
    ],
  },
  {
    id: "robot-human-hands",
    label: "Robot and human hands reaching",
    tags: [
      "ai", "artificial intelligence", "robot", "robotics", "automation", "human",
      "hands", "touch", "machine learning", "interaction", "hci", "human computer interaction",
      "technology", "future", "ethics", "collaboration", "trust", "psychology",
      "cognition", "prosthetics", "engineering", "contact", "reaching", "connection",
    ],
  },
];

const COVER_IDS = COVERS.map((c) => c.id);

/** Is this one of ours? Anything else is refused rather than stored. */
function isCover(id) {
  return COVER_IDS.includes(String(id || ""));
}

/**
 * The pictures matching what someone has typed, best first.
 *
 * A label that starts with the words beats a label that merely contains them, which beats
 * a tag match — so typing "robot" puts the robot first rather than whichever happens to
 * list the word earliest. With nothing typed, everything comes back in its own order.
 */
function searchCovers(query, limit = 8) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return COVERS.slice(0, limit);
  const words = q.split(/\s+/);
  const scored = [];
  for (const c of COVERS) {
    const label = c.label.toLowerCase();
    let best = 0;
    for (const w of words) {
      let s = 0;
      if (label.startsWith(w)) s = 4;
      else if (label.includes(w)) s = 3;
      else if (c.tags.some((t) => t === w)) s = 2;
      else if (c.tags.some((t) => t.includes(w) || w.includes(t))) s = 1;
      best = Math.max(best, s);
    }
    if (best) scored.push({ c, best });
  }
  scored.sort((a, b) => b.best - a.best || COVER_IDS.indexOf(a.c.id) - COVER_IDS.indexOf(b.c.id));
  return scored.slice(0, limit).map((x) => x.c);
}

module.exports = { COVERS, COVER_IDS, isCover, searchCovers };
