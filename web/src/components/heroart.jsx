/**
 * The drawing beside the words on the three directory heroes.
 *
 * Each page gets a picture of the thing it lists, drawn in the same weight of line as
 * the rest of the site and in two colours taken from that page's own photograph, so
 * the drawing belongs to the band it sits on:
 *
 *   studies      a fan of open calls, each with how many places have gone
 *   researchers  a standing, longest bar first, the way the leaderboard reads
 *   groups       labs as rings, overlapping where they share people
 *
 * It answers the pointer rather than moving on its own: whatever is nearest lifts,
 * reaches or breathes, and lights in the brighter of the two colours. The art carries
 * nothing a reader needs, so it is hidden from assistive technology, and under reduced
 * motion it simply sits still.
 */
import { useEffect, useRef } from "react";

/* A small, repeatable source of randomness, so a layout is varied but never different
   from one load to the next. */
function rand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* Landscape, the shape of the space beside the words, so the drawing fills the band
   rather than floating as a square in the middle of it. */
const W = 500;
const H = 360;

/* ---- studies: looking for one ------------------------------------------------
   A field of studies, and a glass to look through. The glass follows the pointer
   and whatever falls under it is drawn larger and brighter — which is the page in
   one gesture. */
function studies() {
  const r = rand(17);
  const marks = [];
  for (let col = 0; col < 8; col++) {
    for (let row = 0; row < 5; row++) {
      if ((col * 3 + row * 5) % 11 === 4) continue; // a few gaps, so it is a scatter
      marks.push({
        x: 34 + col * 60 + (r() - 0.5) * 22,
        y: 46 + row * 68 + (r() - 0.5) * 22,
        sides: [3, 4, 5, 6, 0][Math.floor(r() * 5)], // 0 draws a circle
        size: 7 + r() * 4.5,
        turn: r() * 90,
        i: col * 5 + row,
      });
    }
  }
  return { items: [], pairs: [], marks, glass: { x: 300, y: 176, r: 76 } };
}

/* ---- researchers: the people -------------------------------------------------
   Three figures, each a circle and an arc — the same geometry the groups are drawn
   with. Three rather than a crowd, so they are people rather than a pattern. The
   tick is the ones who have verified an institution. */
function researchers() {
  const set = [
    { x: 92, s: 2.9, tick: true },
    { x: 250, s: 3.6, tick: false },
    { x: 408, s: 2.9, tick: true },
  ];
  return {
    items: set.map((p, i) => ({ type: "person", x: p.x, y: 292, py: 292 - 28 * p.s, s: p.s, tick: p.tick, i })),
    pairs: [],
  };
}

/* ---- groups: the labs -------------------------------------------------------
   Rings, overlapping where two groups share a person. The shared people are the
   only filled marks in the drawing, because they are the point of it. */
function groups() {
  const rings = [
    { type: "ring", x: 150, y: 150, r: 104, edge: true, i: 0 },
    { type: "ring", x: 312, y: 112, r: 80, edge: true, i: 1 },
    { type: "ring", x: 268, y: 250, r: 88, edge: true, i: 2 },
    { type: "ring", x: 404, y: 212, r: 56, edge: true, i: 3 },
  ];
  // Where two rings cross, both crossing points are people in both groups.
  const pairs = [];
  for (let a = 0; a < rings.length; a++) {
    for (let b = a + 1; b < rings.length; b++) {
      const A = rings[a];
      const B = rings[b];
      const dx = B.x - A.x;
      const dy = B.y - A.y;
      const d = Math.hypot(dx, dy);
      if (d >= A.r + B.r || d <= Math.abs(A.r - B.r) || d === 0) continue;
      const m = (A.r * A.r - B.r * B.r + d * d) / (2 * d);
      const hgt = Math.sqrt(Math.max(0, A.r * A.r - m * m));
      const mx = A.x + (m * dx) / d;
      const my = A.y + (m * dy) / d;
      for (const s of [1, -1]) {
        pairs.push({ x: mx + (s * hgt * -dy) / d, y: my + (s * hgt * dx) / d, of: [a, b] });
      }
    }
  }
  return { items: rings, pairs };
}

const PLANS = { studies, researchers, groups };

export function HeroArt({ kind }) {
  const svg = useRef(null);
  const itemEls = useRef([]);
  const pairEls = useRef([]);
  const plan = useRef(null);
  if (!plan.current || plan.current.kind !== kind) plan.current = { kind, ...(PLANS[kind] || studies)() };
  const { items, pairs, marks, glass } = plan.current;
  const lens = useRef(null);   // the glass, which follows the pointer
  const under = useRef(null);  // what it magnifies
  const clip = useRef(null);

  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const band = el.closest(".page-hero") || el;

    let aim = null; // where the pointer is, in the drawing's own coordinates
    const at = items.map(() => 0); // how far each piece has answered, 0 to 1
    let frame = 0;
    let quiet = 0;

    // How near counts depends on the shape. A ring is its edge rather than its
    // middle, or the biggest one would always win; a figure is measured about its
    // middle rather than its feet.
    const REACH = { person: 132, ring: 74 };
    const near = (it) => {
      if (!aim) return Infinity;
      const d = Math.hypot(aim.x - it.x, aim.y - (it.py ?? it.y));
      return it.edge ? Math.abs(Math.hypot(aim.x - it.x, aim.y - it.y) - it.r) : d;
    };

    // Where the glass is, and where it is going. It parks where it started.
    const park = glass ? { x: glass.x, y: glass.y } : null;
    const held = park && { ...park };

    const step = () => {
      let lit = -1;
      let best = Infinity;
      items.forEach((it, i) => {
        const d = near(it);
        if (d < best) {
          best = d;
          lit = i;
        }
      });
      if (!items.length || best > (REACH[items[0].type] ?? 120)) lit = -1;

      if (held) {
        const want = aim || park;
        held.x += (want.x - held.x) * 0.16;
        held.y += (want.y - held.y) * 0.16;
        const x = held.x.toFixed(2);
        const y = held.y.toFixed(2);
        if (lens.current) lens.current.setAttribute("transform", `translate(${(held.x - glass.x).toFixed(2)} ${(held.y - glass.y).toFixed(2)})`);
        if (clip.current) {
          clip.current.setAttribute("cx", x);
          clip.current.setAttribute("cy", y);
        }
        // The field, blown up about the middle of the glass: what you would see
        // through it rather than a copy laid on top.
        if (under.current) {
          const m = 1.45;
          under.current.setAttribute("transform", `translate(${(held.x * (1 - m)).toFixed(2)} ${(held.y * (1 - m)).toFixed(2)}) scale(${m})`);
        }
      }

      items.forEach((it, i) => {
        const want = i === lit ? 1 : 0;
        at[i] += (want - at[i]) * 0.17;
        const g = itemEls.current[i];
        if (!g) return;
        const t = at[i];
        // Each kind answers in its own way: a person steps forward, a study on the
        // dial swells as the needle reaches it, a ring breathes.
        if (it.type === "person") g.setAttribute("transform", `translate(0 ${(-12 * t).toFixed(2)})`);
        else {
          const s = 1 + 0.045 * t;
          g.setAttribute("transform", `translate(${(it.x * (1 - s)).toFixed(2)} ${(it.y * (1 - s)).toFixed(2)}) scale(${s.toFixed(4)})`);
        }
        if (t > 0.5) g.setAttribute("data-on", "1");
        else g.removeAttribute("data-on");
      });
      // A shared person belongs to two groups, so either one lighting lights them.
      pairs.forEach((p, i) => {
        const n = pairEls.current[i];
        if (!n) return;
        if (p.of.includes(lit)) n.setAttribute("data-on", "1");
        else n.removeAttribute("data-on");
      });

      const moving =
        aim ||
        at.some((v) => v > 0.01) ||
        (held && (Math.abs(held.x - park.x) > 0.3 || Math.abs(held.y - park.y) > 0.3));
      quiet = moving ? 0 : quiet + 1;
      frame = quiet > 2 ? 0 : requestAnimationFrame(step);
    };
    const wake = () => {
      if (!frame) frame = requestAnimationFrame(step);
    };

    const move = (e) => {
      const box = el.getBoundingClientRect();
      if (!box.width) return;
      aim = { x: ((e.clientX - box.left) / box.width) * W, y: ((e.clientY - box.top) / box.height) * H };
      wake();
    };
    const leave = () => {
      aim = null;
      wake();
    };
    band.addEventListener("pointermove", move);
    band.addEventListener("pointerleave", leave);
    return () => {
      band.removeEventListener("pointermove", move);
      band.removeEventListener("pointerleave", leave);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [kind, items, pairs, glass]);

  return (
    <svg
      ref={svg}
      className={`hero-art hero-art-${kind}`}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid meet"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      {marks && <Glass marks={marks} glass={glass} lens={lens} under={under} clip={clip} />}
      {items.map((it, i) => (
        <g key={i} className="hero-piece" ref={(n) => (itemEls.current[i] = n)}>
          {it.type === "person" && <Person it={it} />}
          {it.type === "ring" && (
            <circle className="dr ring" pathLength="1" style={{ "--d": it.i }} cx={it.x} cy={it.y} r={it.r} />
          )}
        </g>
      ))}
      {pairs.map((p, i) => (
        <circle
          key={i}
          ref={(n) => (pairEls.current[i] = n)}
          className="pop shared"
          style={{ "--d": 4 + (i % 4) }}
          cx={p.x}
          cy={p.y}
          r="5"
        />
      ))}
    </svg>
  );
}

/** The field of studies and the glass over it. The field is drawn twice: once
    plainly, and once blown up and clipped to the lens, which is what gives the
    glass something to show. */
function Glass({ marks, glass, lens, under, clip }) {
  return (
    <g className="glass-set">
      <g className="field">
        {marks.map((m) => (
          <Mark key={m.i} m={m} />
        ))}
      </g>
      <defs>
        <clipPath id="hero-lens">
          <circle ref={clip} cx={glass.x} cy={glass.y} r={glass.r - 1} />
        </clipPath>
      </defs>
      <g clipPath="url(#hero-lens)">
        <g ref={under} className="field through">
          {marks.map((m) => (
            <Mark key={m.i} m={m} big />
          ))}
        </g>
      </g>
      {/* The glass itself: the rim, the light across it, and the handle. */}
      <g ref={lens} className="lens">
        <circle className="lens-glint" cx={glass.x} cy={glass.y} r={glass.r - 1} />
        <circle className="dr rim" pathLength="1" style={{ "--d": 5 }} cx={glass.x} cy={glass.y} r={glass.r} />
        <path
          className="dr glint"
          pathLength="1"
          style={{ "--d": 6 }}
          d={`M${glass.x - glass.r * 0.52} ${glass.y - glass.r * 0.3}a${glass.r * 0.66} ${glass.r * 0.66} 0 0 1 ${glass.r * 0.46} ${-glass.r * 0.44}`}
        />
        <line
          className="handle"
          x1={glass.x + glass.r * 0.72}
          y1={glass.y + glass.r * 0.72}
          x2={glass.x + glass.r * 0.72 + 44}
          y2={glass.y + glass.r * 0.72 + 44}
        />
      </g>
    </g>
  );
}

/** One study in the field: a shape, so that finding one is finding something in
    particular rather than another dot. */
function Mark({ m, big }) {
  const pts = [];
  for (let k = 0; k < m.sides; k++) {
    const a = (k / m.sides) * Math.PI * 2 - Math.PI / 2 + (m.turn * Math.PI) / 180;
    pts.push(`${(m.x + Math.cos(a) * m.size).toFixed(1)},${(m.y + Math.sin(a) * m.size).toFixed(1)}`);
  }
  const d = { "--d": m.i % 6 };
  return (
    <g>
      {m.sides ? (
        <polygon className="dr shape" pathLength="1" style={d} points={pts.join(" ")} />
      ) : (
        <circle className="dr shape" pathLength="1" style={d} cx={m.x} cy={m.y} r={m.size} />
      )}
      {big && <circle className="pop core" style={d} cx={m.x} cy={m.y} r="2.4" />}
    </g>
  );
}

/** A researcher. A circle for the head and a dome for the shoulders, which is the
    same geometry the groups are drawn with. The tick is the ones who have verified
    an institution.
 *
 * The size is worked into the coordinates rather than applied as a scale, so every
 * figure is drawn with the same weight of line however big it is — and so the
 * draw-in, which measures itself along the path, is not thrown out by a transform.
 */
function Person({ it }) {
  const d = it.i;
  const s = it.s;
  const n = (v) => +(v * s).toFixed(2);
  return (
    <g transform={`translate(${it.x} ${it.y})`}>
      {/* The dome's top and the head's underside meet, so it reads as one figure. */}
      <path
        className="dr body"
        pathLength="1"
        style={{ "--d": d + 1 }}
        d={`M${-n(20)} 0a${n(20)} ${n(26)} 0 0 1 ${n(40)} 0`}
      />
      <circle className="dr head-o" pathLength="1" style={{ "--d": d }} cx="0" cy={-n(38)} r={n(11)} />
      <circle className="pop face" style={{ "--d": d }} cx="0" cy={-n(38)} r={n(5.2)} />
      {it.tick && (
        <path
          className="dr mark"
          pathLength="1"
          style={{ "--d": d + 1 }}
          d={`M${n(16)} ${-n(44)}l${n(3.4)} ${n(3.6)} ${n(6)} ${-n(7)}`}
        />
      )}
    </g>
  );
}
