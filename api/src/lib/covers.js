"use strict";
// The pictures a researcher can put on a study card.
// The web app mirrors this file in web/src/lib/covers.js, so a change here must be made there too.
//
// Not an upload. A study card is the first thing a participant sees, and an open upload
// field on a public card is a licensing problem, a moderation problem and a performance
// problem at once. A fixed set sidesteps all three: the pictures are chosen once, served
// from /img/covers, and the study stores only which one — so a card cannot carry anything
// nobody has looked at.
//
// Each picture is tagged with the disciplines it suits, spelled exactly as FIELDS spells
// them, and then with the words someone might actually type. Every discipline on the
// platform matches at least one picture, so typing your own field always returns
// something rather than nothing.

const COVERS = [
  {
    id: "petri-dish",
    label: "Culture plate in a gloved hand",
    tags: ["Biology", "Chemistry", "Medicine", "Public health", "Environmental science",
      "biology", "microbiology", "lab", "laboratory", "petri dish", "culture", "bacteria",
      "cells", "specimen", "experiment", "science", "sample", "growth", "agar", "sterile"],
  },
  {
    id: "microscope",
    label: "Microscope objectives",
    tags: ["Biology", "Medicine", "Chemistry", "Neuroscience", "Nursing",
      "microscope", "lab", "laboratory", "cells", "slide", "histology", "pathology",
      "magnification", "tissue", "science", "observation", "optics", "specimen"],
  },
  {
    id: "sample-vials",
    label: "Sample vials in a rack",
    tags: ["Medicine", "Nursing", "Public health", "Biology", "Chemistry",
      "samples", "vials", "test tubes", "blood", "clinical", "diagnostics", "screening",
      "trial", "pathology", "hospital", "phlebotomy", "assay", "biobank", "health"],
  },
  {
    id: "pharmacy-lab",
    label: "Weighing capsules in a pharmacy lab",
    tags: ["Medicine", "Chemistry", "Nursing", "Public health",
      "pharmacy", "pharmacology", "capsules", "medication", "drug", "dosage", "compounding",
      "formulation", "weighing", "trial", "treatment", "prescription", "clinical"],
  },
  {
    id: "medical-scans",
    label: "Reading MRI and X-ray scans",
    tags: ["Medicine", "Neuroscience", "Cognitive science", "Psychology", "Nursing",
      "Developmental psychology", "mri", "scan", "x-ray", "radiology", "imaging", "brain",
      "diagnosis", "clinician", "anatomy", "hospital", "neuroimaging", "fmri", "doctor"],
  },
  {
    id: "network-cables",
    label: "Fibre optic network",
    tags: ["Computer science", "Engineering",
      "network", "internet", "online", "cables", "fibre", "fiber", "server", "data centre",
      "data center", "cloud", "infrastructure", "connectivity", "telecoms", "broadband",
      "web", "remote", "digital", "systems", "computing"],
  },
  {
    id: "data-identity",
    label: "Binary code across a face",
    tags: ["Computer science", "Human–computer interaction", "Psychology", "Cognitive science",
      "Sociology", "Linguistics", "data", "privacy", "identity", "surveillance", "security",
      "cybersecurity", "binary", "biometrics", "anonymity", "profiling", "digital", "ai",
      "algorithm", "face", "recognition", "ethics"],
  },
  {
    id: "robot-human-hands",
    label: "Robot and human hands reaching",
    tags: ["Human–computer interaction", "Computer science", "Engineering", "Philosophy",
      "Psychology", "ai", "artificial intelligence", "robot", "robotics", "automation",
      "human", "hands", "hci", "trust", "ethics", "interaction", "prosthetics", "machine",
      "machine learning", "collaboration", "future", "touch"],
  },
  {
    id: "code-screen",
    label: "Code on a screen",
    tags: ["Computer science", "Mathematics", "Engineering", "Linguistics", "Education",
      "code", "programming", "software", "python", "developer", "syntax", "script",
      "debugging", "computing", "language", "algorithm", "engineering", "data science"],
  },
  {
    id: "processor",
    label: "Processor on a motherboard",
    tags: ["Computer science", "Engineering", "Physics",
      "processor", "cpu", "chip", "motherboard", "hardware", "silicon", "semiconductor",
      "electronics", "computing", "circuit", "architecture", "performance", "components"],
  },
  {
    id: "circuit-board",
    label: "Circuit board close up",
    tags: ["Engineering", "Computer science", "Physics",
      "circuit", "electronics", "pcb", "board", "components", "hardware", "soldering",
      "electrical", "microelectronics", "sensors", "embedded", "wiring", "devices"],
  },
  {
    id: "gears",
    label: "Precision gears",
    tags: ["Engineering", "Physics", "Mathematics", "History",
      "gears", "cogs", "mechanical", "mechanism", "machine", "machinery", "precision",
      "clockwork", "mechanics", "torque", "manufacturing", "design", "heritage"],
  },
  {
    id: "motorsport",
    label: "In the pit lane",
    tags: ["Engineering", "Physics",
      "motorsport", "racing", "car", "automotive", "vehicle", "pit", "mechanic", "tyres",
      "aerodynamics", "performance", "driving", "speed", "reaction time", "sport"],
  },
  {
    id: "aircraft",
    label: "Aircraft at sunrise",
    tags: ["Engineering", "Environmental science", "Economics", "Psychology",
      "aviation", "aircraft", "plane", "flight", "airport", "runway", "aerospace",
      "transport", "travel", "emissions", "logistics", "pilot", "fatigue", "shift work"],
  },
  {
    id: "railway",
    label: "Train at the platform",
    tags: ["Engineering", "Sociology", "Economics", "Environmental science", "Public health",
      "Anthropology", "train", "rail", "railway", "metro", "underground", "station",
      "commute", "commuting", "transport", "public transport", "mobility", "urban",
      "infrastructure", "travel", "city"],
  },
  {
    id: "construction-crane",
    label: "Tower crane at sunset",
    tags: ["Engineering", "Environmental science", "Sociology", "Economics", "Anthropology",
      "construction", "crane", "building", "civil engineering", "site", "infrastructure",
      "housing", "urban", "development", "architecture", "planning", "safety", "labour"],
  },
  {
    id: "finance-charts",
    label: "Charts under a magnifying glass",
    tags: ["Economics", "Behavioural economics", "Mathematics", "Political science",
      "Sociology", "finance", "markets", "trading", "investment", "money", "statistics",
      "analysis", "data", "business", "forecasting", "risk", "decision making", "charts",
      "modelling", "econometrics", "policy", "survey"],
  },
  {
    id: "physics-notes",
    label: "Worked equations",
    tags: ["Physics", "Mathematics", "Education", "Engineering", "Philosophy",
      "Developmental psychology", "equations", "formula", "maths", "math", "mechanics",
      "problem solving", "notes", "teaching", "learning", "study", "students", "school",
      "university", "reasoning", "calculation", "theory", "whiteboard"],
  },
];

const COVER_IDS = COVERS.map((c) => c.id);

/** Where a picture is served from. The files sit in web/public/img/covers. */
function coverSrc(id) {
  return COVER_IDS.includes(String(id || "")) ? `/img/covers/${id}.webp` : null;
}

/** Is this one of ours? Anything else is refused rather than stored. */
function isCover(id) {
  return COVER_IDS.includes(String(id || ""));
}

/**
 * The pictures matching what someone has typed, best first.
 *
 * A label that starts with the words beats a label that merely contains them, which beats
 * an exact tag, which beats a partial one — so typing "robot" puts the robot first rather
 * than whichever picture happens to list the word earliest. With nothing typed, everything
 * comes back in its own order.
 */
function searchCovers(query, limit = 8) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return COVERS.slice(0, limit);
  const words = q.split(/\s+/).filter(Boolean);
  const scored = [];
  for (const c of COVERS) {
    const label = c.label.toLowerCase();
    const tags = c.tags.map((t) => t.toLowerCase());
    let total = 0;
    for (const w of words) {
      let s = 0;
      if (label.startsWith(w)) s = 5;
      else if (label.includes(w)) s = 4;
      else if (tags.some((t) => t === w)) s = 3;
      else if (tags.some((t) => t.startsWith(w))) s = 2;
      else if (tags.some((t) => t.includes(w) || (w.length > 3 && w.includes(t)))) s = 1;
      total += s;
    }
    // The whole phrase as one tag beats the sum of its words: "public health" should put
    // the health pictures first rather than everything tagged "public" or "health".
    if (tags.some((t) => t === q)) total += 4;
    if (total) scored.push({ c, total });
  }
  scored.sort((a, b) => b.total - a.total || COVER_IDS.indexOf(a.c.id) - COVER_IDS.indexOf(b.c.id));
  return scored.slice(0, limit).map((x) => x.c);
}

module.exports = { COVERS, COVER_IDS, coverSrc, isCover, searchCovers };
