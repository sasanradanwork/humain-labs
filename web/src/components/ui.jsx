import { useId } from "react";
import { hash, initials, rng, fmtDate, daysLeft, sortName } from "../lib/util.js";
import { S, AUTH } from "../lib/store.js";
import { COUNTRY_CODES, DISCIPLINES } from "../lib/lists.js";

/* ---------- icons ---------- */
const s = (p) => ({ fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", ...p });
export const Icon = {
  search: () => (
    <svg width="15" height="15" viewBox="0 0 24 24" {...s()} aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  ),
  globe: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" {...s({ strokeLinecap: "butt" })} aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20" />
    </svg>
  ),
  inst: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" {...s({ strokeLinecap: "butt" })} aria-hidden="true">
      <path d="M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6" />
    </svg>
  ),
  mail: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" {...s({ strokeLinecap: "butt" })} aria-hidden="true">
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m22 7-10 6L2 7" />
    </svg>
  ),
  linkedin: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 9.5h4V21H3zM9.5 9.5h3.8v1.6h.05c.53-1 1.83-2.05 3.77-2.05 4.03 0 4.78 2.65 4.78 6.1V21h-4v-5.1c0-1.22-.02-2.8-1.7-2.8-1.71 0-1.97 1.33-1.97 2.7V21h-4z" />
    </svg>
  ),
  scholar: () => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 3 1 9l11 6 9-4.91V17h2V9zM5 13.18v4L12 21l7-3.82v-4L12 17z" />
    </svg>
  ),
  book: () => (
    <svg width="18" height="18" viewBox="0 0 24 24" {...s({ strokeLinecap: "butt" })} aria-hidden="true">
      <path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2zM22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z" />
    </svg>
  ),
  x: () => (
    <svg width="18" height="18" viewBox="0 0 24 24" {...s()} aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  ),
  down: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" {...s()} aria-hidden="true">
      <path d="M12 3v12m0 0 5-5m-5 5-5-5M4 21h16" />
    </svg>
  ),
  sun: () => (
    <svg width="18" height="18" viewBox="0 0 24 24" {...s()} aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </svg>
  ),
  moon: () => (
    <svg width="18" height="18" viewBox="0 0 24 24" {...s({ strokeLinejoin: "round" })} aria-hidden="true">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  ),
  clock: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" {...s({ strokeWidth: 2.4 })} aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  ),
  linkedin: () => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.45 20.45h-3.56v-5.57c0-1.33-.03-3.04-1.85-3.04-1.85 0-2.13 1.45-2.13 2.94v5.67H9.35V9h3.41v1.56h.05a3.74 3.74 0 0 1 3.37-1.85c3.6 0 4.27 2.37 4.27 5.46zM5.34 7.43a2.07 2.07 0 1 1 0-4.13 2.07 2.07 0 0 1 0 4.13M7.12 20.45H3.56V9h3.56zM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.22.79 24 1.77 24h20.45c.98 0 1.78-.78 1.78-1.73V1.73C24 .77 23.2 0 22.22 0" />
    </svg>
  ),
  refresh: () => (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20.5 11a8.5 8.5 0 1 0-.9 5" />
      <path d="M20.4 20.2V15h-5.2" />
    </svg>
  ),
  roadmap: () => (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2.6 13.9 8l5.6.2-4.4 3.5 1.6 5.4L12 14l-4.7 3.1 1.6-5.4L4.5 8.2 10.1 8z" />
      <path d="M12 19.5V22" />
    </svg>
  ),
  history: () => (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 12a8.5 8.5 0 1 0 2.2-5.7" />
      <path d="M3.3 3.4v4.3h4.3" />
      <path d="M12 7.6V12l3 1.8" />
    </svg>
  ),
  pin: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11" />
      <circle cx="12" cy="10" r="2.4" />
    </svg>
  ),
  voteUp: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 19V5M5 12l7-7 7 7" />
    </svg>
  ),
  voteDown: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5v14M19 12l-7 7-7-7" />
    </svg>
  ),
  chev: () => (
    <svg className="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  ),
  alert: () => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 9v4.5M12 17h.01M10.3 3.9 1.9 18.3A2 2 0 0 0 3.6 21.3h16.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0" />
    </svg>
  ),
  // The social network's logo. Named xcom, not x: a second `x` key here silently
  // replaced the close cross above it, so every remove button drew this instead.
  signout: () => (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14.5 3.5h3a2.5 2.5 0 0 1 2.5 2.5v12a2.5 2.5 0 0 1-2.5 2.5h-3" />
      <path d="M10 16.5 14.5 12 10 7.5" />
      <path d="M14.5 12H3.5" />
    </svg>
  ),
  instagram: () => (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.05" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="1.7" y="1.7" width="20.6" height="20.6" rx="5.9" />
      <circle cx="12" cy="12" r="4.7" />
      <circle cx="17.9" cy="6.1" r="1.3" fill="currentColor" stroke="none" />
    </svg>
  ),
  xcom: () => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18.9 1.15h3.68l-8.04 9.19L24 22.85h-7.4l-5.8-7.58-6.64 7.58H.47l8.6-9.83L0 1.15h7.59l5.24 6.93zm-1.29 19.5h2.04L6.49 3.24H4.3z" />
    </svg>
  ),
  cookie: () => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21.9 11.3a9 9 0 1 1-9.2-9.2 5 5 0 0 0 4.7 4.5 5 5 0 0 0 4.5 4.7" />
      <circle cx="9" cy="10" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="14" cy="14.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="8.5" cy="15.5" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  ),
  check: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" {...s({ strokeWidth: 3, strokeLinejoin: "round" })} aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  ),
  eye: () => (
    <svg width="15" height="15" viewBox="0 0 24 24" {...s({ strokeLinejoin: "round" })} aria-hidden="true">
      <path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12z" />
      <circle cx="12" cy="12" r="3.1" />
    </svg>
  ),
  eyeOff: () => (
    <svg width="15" height="15" viewBox="0 0 24 24" {...s({ strokeLinejoin: "round" })} aria-hidden="true">
      <path d="M10.6 6.1A9.9 9.9 0 0 1 12 5.5c6.2 0 10 6.5 10 6.5a18 18 0 0 1-3.3 4.1M6.5 7.9A17.6 17.6 0 0 0 2 12s3.8 6.5 10 6.5a9.8 9.8 0 0 0 3.3-.55" />
      <path d="M9.9 9.9a3.1 3.1 0 0 0 4.3 4.3" />
      <path d="M3 3l18 18" />
    </svg>
  ),
  lab: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" {...s({ strokeLinejoin: "round" })} aria-hidden="true">
      <path d="M10 3v7L4.6 18.4A2 2 0 0 0 6.3 21.5h11.4a2 2 0 0 0 1.7-3.1L14 10V3" />
      <path d="M8.5 3h7M7.6 15h8.8" />
    </svg>
  ),
  lock: () => (
    <svg width="11" height="11" viewBox="0 0 24 24" {...s({ strokeLinejoin: "round" })} aria-hidden="true">
      <rect x="4" y="10.5" width="16" height="10" rx="2.5" />
      <path d="M8 10.5V7a4 4 0 0 1 8 0v3.5" />
    </svg>
  ),
  // An academic's post: a mortarboard, for the position they hold.
  post: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" {...s({ strokeLinejoin: "round" })} aria-hidden="true">
      <path d="M12 4 2 9l10 5 10-5-10-5Z" />
      <path d="M6 11.2V16c0 1.6 2.7 3 6 3s6-1.4 6-3v-4.8" />
    </svg>
  ),
  pencil: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" {...s({ strokeLinejoin: "round" })} aria-hidden="true">
      <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" />
      <path d="M14.5 5.5 18.5 9.5" />
    </svg>
  ),
  people: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" {...s({ strokeLinejoin: "round" })} aria-hidden="true">
      <circle cx="9" cy="8" r="3.4" />
      <path d="M3 20a6 6 0 0 1 12 0" />
      <path d="M16.5 5.2a3.4 3.4 0 0 1 0 6.6M17 14.6a6 6 0 0 1 4 5.4" />
    </svg>
  ),
  star: () => (
    <svg width="15" height="15" viewBox="0 0 24 24" {...s({ strokeLinejoin: "round" })} aria-hidden="true">
      <path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1L3.2 9.4l6.1-.9z" />
    </svg>
  ),
  trophy: () => (
    <svg width="15" height="15" viewBox="0 0 24 24" {...s({ strokeLinejoin: "round" })} aria-hidden="true">
      <path d="M7 4h10v5a5 5 0 0 1-10 0z" />
      <path d="M7 5H4v2a3 3 0 0 0 3 3M17 5h3v2a3 3 0 0 1-3 3" />
      <path d="M12 14v3M9 20h6M10 17h4" />
    </svg>
  ),
  ms: () => (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#F25022" d="M2 2h9.5v9.5H2z" />
      <path fill="#7FBA00" d="M12.5 2H22v9.5h-9.5z" />
      <path fill="#00A4EF" d="M2 12.5h9.5V22H2z" />
      <path fill="#FFB900" d="M12.5 12.5H22V22h-9.5z" />
    </svg>
  ),
  gh: () => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.7 5.4-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5z" />
    </svg>
  ),
};

/* ---------- the HumAIn Labs wordmark ---------- */
// Colours come from CSS variables, so it works on the light header and the dark homepage alike.
export function Logo({ animated = false, steam = animated, className = "logo" }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg
      className={className + (animated ? " animated" : "")}
      viewBox={steam ? "30 -26 436 116" : "30 12 436 76"}
      role="img"
      aria-label="HumAIn Labs"
    >
      <defs>
        <clipPath id={`${id}-base`}>
          <rect x="-20" y="0" width="100" height="80" />
        </clipPath>
        <clipPath id={`${id}-flask`}>
          <path d="M19 20V40L2.5 71Q-1 80 8 80H48Q57 80 53.5 71L37 40V20Z" />
        </clipPath>
      </defs>
      <g fill="none" strokeWidth="9" strokeLinejoin="round" strokeLinecap="butt">
        <path className="lg-ink" transform="translate(40 0)" d="M0 20V80M44 20V80M0 50H44" />
        <path className="lg-ink" transform="translate(103 0)" d="M0 33.5V60A20 20 0 0 0 40 60M40 33.5V80" />
        <path className="lg-ink" transform="translate(160 0)" d="M0 33.5V80M0 56A18 18 0 0 1 36 56V80M36 56A18 18 0 0 1 72 56V80" />
        <path className="lg-acc" transform="translate(248 0)" d="M-1.8 84L27 22.5L55.8 84" clipPath={`url(#${id}-base)`} />
        <path className="lg-acc" transform="translate(319 0)" d="M0 20V80" />
        <path className="lg-ink" transform="translate(338 0)" d="M0 33.5V80M0 56A18 18 0 0 1 36 56V80" />
      </g>
      <g transform="translate(400 0)">
        <g clipPath={`url(#${id}-flask)`}>
          <g className="liquid">
            <path className="wave back lg-fill" d="M-10 57 q7 -3 14 0 t14 0 t14 0 t14 0 t14 0 t14 0 t14 0 t14 0 V90 H-10 Z" />
            <path className="wave lg-fill" d="M-10 58 q7 -3.5 14 0 t14 0 t14 0 t14 0 t14 0 t14 0 t14 0 t14 0 V90 H-10 Z" />
          </g>
          {animated && (
            <g className="lg-bubbles">
              {[[18, 76, 2.4, 0], [30, 77, 3, 0.7], [39, 75, 2, 1.4], [24, 74, 1.8, 2], [35, 78, 2.6, 1.1]].map(([cx, cy, r, d]) => (
                <circle key={cx} className="bubble" cx={cx} cy={cy} r={r} style={{ animationDelay: `${d}s` }} />
              ))}
            </g>
          )}
        </g>
        {steam && (
          <g className="lg-steam">
            {[[26, 2.6, 0.2, "-5px"], [30, 1.9, 1.3, "6px"], [28, 3.2, 2.3, "-1px"]].map(([cx, r, d, dx]) => (
              <circle key={`${cx}-${d}`} className="steam" cx={cx} cy="14" r={r} style={{ animationDelay: `${d}s`, "--dx": dx }} />
            ))}
          </g>
        )}
        <path
          className="lg-ink"
          d="M19 20V40L2.5 71Q-1 80 8 80H48Q57 80 53.5 71L37 40V20M11 20H45"
          fill="none"
          strokeWidth="9"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}

/* ---------- generated cover art: a small field-plot of orbits and dots ---------- */
export function Cover({ seed, label = "" }) {
  const r = rng(hash(seed));
  const t = hash(label || seed) % 5;
  const bg = `var(--t${t}b)`;
  const fg = `var(--t${t}f)`;
  const dots = [];
  for (let x = 0; x < 16; x++)
    for (let y = 0; y < 9; y++)
      if (r() > 0.62) dots.push([10 + x * 20, 10 + y * 20]);
  const rings = [];
  const n = 3 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) rings.push([r() * 320, r() * 180, 30 + r() * 120, 1 + r() * 1.4, 0.25 + r() * 0.5]);
  const blob = [60 + r() * 200, 40 + r() * 100, 8 + r() * 14];
  return (
    <svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="320" height="180" style={{ fill: bg }} />
      {dots.map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.6" style={{ fill: fg }} opacity=".35" />
      ))}
      {rings.map(([cx, cy, rad, w, o], i) => (
        <circle key={i} cx={cx.toFixed(1)} cy={cy.toFixed(1)} r={rad.toFixed(1)} fill="none" style={{ stroke: fg }} strokeWidth={w.toFixed(1)} opacity={o.toFixed(2)} />
      ))}
      <circle cx={blob[0].toFixed(1)} cy={blob[1].toFixed(1)} r={blob[2].toFixed(1)} style={{ fill: fg }} opacity=".85" />
    </svg>
  );
}

/**
 * A country's flag, beside its name.
 *
 * Drawn from the two regional-indicator letters for the country's ISO code, so there is
 * no image to download and it stays sharp at any size. Windows ships no flag glyphs and
 * shows the two letters instead, which still reads as a country marker. The flag is
 * decorative: the country's name is always written next to it.
 */
export function Flag({ country, size = 15 }) {
  const code = COUNTRY_CODES[country];
  if (!code) return null;
  return (
    <img
      className="flag"
      src={`/img/flags/${code.toLowerCase()}.png`}
      width={Math.round((size * 4) / 3)}
      height={size}
      alt=""
      // Decorative: the country's name is always written next to it.
      aria-hidden="true"
      loading="lazy"
      decoding="async"
    />
  );
}

/**
 * Initials in the profile's own colour, or the researcher's photo once it has arrived.
 * The initials stay underneath rather than being swapped out, so a slow or missing
 * picture leaves a face-shaped thing in the layout instead of a hole.
 */
/**
 * Someone's face, or their initials where there is no photo.
 *
 * `square` gives it the rounded-square of an icon button instead of a circle, for the
 * one place it sits in a row of them — in the header beside the bell, where a circle
 * among squares reads as a different kind of control rather than the same one.
 */
export function Avatar({ name, size = 40, src = null, square = false }) {
  const t = hash(name) % 5;
  return (
    <span
      className={"avatar" + (src ? " has-photo" : "") + (square ? " avatar-square" : "")}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38), background: `var(--t${t}b)`, color: `var(--t${t}f)` }}
      aria-hidden="true"
    >
      {initials(name)}
      {src && <img src={src} alt="" loading="lazy" decoding="async" />}
    </span>
  );
}

/* ---------- badges ---------- */
export function VerifiedBadge({ v, withDomain = true }) {
  if (!v) return null;
  const tip = `Institution email verified${v.domain ? ` (@${v.domain})` : ""}${v.at ? ` on ${fmtDate(v.at)}` : ""}`;
  return (
    <span className="verified" title={tip}>
      <Icon.check /> Verified{withDomain && v.domain ? <span className="vd">@{v.domain}</span> : null}
    </span>
  );
}
export const UnverifiedBadge = () => (
  <span className="unverified" title="This researcher hasn't verified an institution email yet">
    Not verified
  </span>
);
export function DeadlinePill({ study }) {
  const d = daysLeft(study);
  if (d === null) return null;
  if (d < 0)
    return (
      <span className="deadline closed">
        <Icon.clock /> Closed
      </span>
    );
  const text =
    d === 0 ? "Closes today"
    : d === 1 ? "Closes tomorrow"
    : d <= 14 ? `Closes in ${d} days`
    : `Closes ${new Date(study.closesAt + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
  return (
    <span className={"deadline" + (d <= 7 ? " urgent" : "")} title={`Applications close on ${fmtDate(study.closesAt)}`}>
      <Icon.clock /> {text}
    </span>
  );
}
export function TrendChips({ t }) {
  return (
    <>
      {t.rising && <span className="chip-t rising">Rising</span>}
      {t.isNew && <span className="chip-t new">New</span>}
    </>
  );
}

/* ---------- links out ---------- */
export const LinkedInLink = ({ url, className = "btn btn-blue icon-btn" }) =>
  url ? (
    <a className={className} href={url} target="_blank" rel="noopener" aria-label="LinkedIn profile" title="LinkedIn profile">
      <Icon.linkedin />
    </a>
  ) : null;
export const ScholarLink = ({ url, className = "btn btn-blue icon-btn" }) =>
  url ? (
    <a className={className} href={url} target="_blank" rel="noopener" aria-label="Google Scholar profile" title="Google Scholar profile">
      <Icon.scholar />
    </a>
  ) : null;

/* ---------- publication radar ---------- */

/* ---------- interest sparkline ---------- */
export function Spark({ vals, w = 84, h = 26, area = false, className = "spark" }) {
  const step = w / (vals.length - 1);
  const pts = vals.map((v, i) => [i * step, h - 3 - v * (h - 6)]);
  const d = "M" + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(" L");
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg className={className} viewBox={`0 0 ${w} ${h}`} width={w} height={h} preserveAspectRatio="none" aria-hidden="true">
      {area && <path className="spark-area" d={`${d} L${w} ${h} L0 ${h} Z`} />}
      <path className="spark-line" d={d} />
      {!area && <circle className="spark-dot" cx={lx.toFixed(1)} cy={ly.toFixed(1)} r="2.5" />}
    </svg>
  );
}

export const sortByName = (a, b) => sortName(a.name).localeCompare(sortName(b.name));

/**
 * The discipline, shown as its place in STEM: the four initials with theirs picked out.
 * It says which of the four they file under and what the other three are in one mark.
 */
export function Stem({ discipline }) {
  const mine = DISCIPLINES.indexOf(discipline);
  if (mine === -1) return <span className="ppt-caption">Researcher</span>;
  return (
    <span className="stem" title={`${discipline} — one of the four disciplines`}>
      <span className="stem-letters" aria-hidden="true">
        {DISCIPLINES.map((d, i) => (
          <b key={d} className={i === mine ? "is-mine" : ""}>
            {d[0]}
          </b>
        ))}
      </span>
      <span className="stem-word">{discipline}</span>
    </span>
  );
}

/**
 * How far a researcher has got through checking: L1 is an institution email confirmed by
 * code, L2 adds a documentary identity check, L3 adds a payment card on file. One
 * marking replaces the separate pills, so the record carries a level the way a document
 * carries a class. Each rung is named "<thing> verified" so the ladder reads as one scale
 * rather than three unrelated badges.
 *
 * The third rung answers the question a participant actually has before applying. The
 * first two say the researcher is who they claim to be; only this one says they can pay
 * — and since a place is charged the moment somebody starts, a card on file is the
 * difference between a study that can pay and one that cannot begin.
 */
const LEVELS = ["Not verified", "Email verified", "Identity verified", "Payment verified"];

export function VerificationLevel({ r }) {
  const level = r.idVerified && r.canPay ? 3 : r.idVerified ? 2 : r.verified ? 1 : 0;
  const at = r.verified && r.verified.domain ? ` (@${r.verified.domain})` : "";
  const why = [
    "No institution email has been verified yet.",
    `Institution email verified${at}. No identity check has been completed.`,
    `Institution email verified${at}, and identity documents checked. No payment card on file yet.`,
    `Institution email verified${at}, identity documents checked, and a payment card on file — places on their studies can be paid for.`,
  ][level];
  return (
    <span className={`vlvl vlvl-${level}`} title={why}>
      <b aria-hidden="true">Level {level}</b>
      <span>
        <span className="sr-only">Verification level {level}: </span>
        {LEVELS[level]}
      </span>
    </span>
  );
}
