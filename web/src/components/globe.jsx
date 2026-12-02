/**
 * The globe behind the home page's opening words.
 *
 * The world as a field of dots on a sphere: one dot per patch of land, none on the water, so the
 * continents are drawn by what is missing as much as by what is there. It turns on its own, slowly,
 * and anyone can take hold of it and spin it — the cursor changes to a hand over it to say so.
 *
 * It is a canvas rather than SVG because every dot moves on every frame; eighteen thousand elements
 * in the document would not hold sixty frames a second. The dots are gathered into a handful of
 * paths by how near the front they are, so a frame costs a few fills rather than a few thousand.
 */
import { useEffect, useRef } from "react";
import { RUNS, STEP } from "../data/land.js";
import { reducedMotion } from "../lib/ui.jsx";

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;

/** Unwrap the land grid into unit vectors on the sphere. Done once, kept for every later mount. */
let CACHE = null;
function land() {
  if (CACHE) return CACHE;
  const bytes = atob(RUNS);
  const rows = Math.round(180 / STEP);

  // How many slots each row holds, and where each row starts in the slot run.
  const width = new Int32Array(rows);
  const start = new Int32Array(rows + 1);
  for (let r = 0; r < rows; r++) {
    const lat = -90 + STEP * (r + 0.5);
    width[r] = Math.max(1, Math.round((360 * Math.cos(lat * RAD)) / STEP));
    start[r + 1] = start[r] + width[r];
  }

  const xs = [];
  const ys = [];
  const zs = [];
  let slot = 0;
  let isLand = false; // the first run is water
  let row = 0;
  for (let i = 0; i < bytes.length; ) {
    let run = 0;
    let b = bytes.charCodeAt(i++);
    while (b === 255) {
      run += 255;
      b = bytes.charCodeAt(i++);
    }
    run += b;
    if (isLand) {
      for (let k = 0; k < run; k++) {
        const s = slot + k;
        while (row + 1 < rows && s >= start[row + 1]) row++;
        const lat = (-90 + STEP * (row + 0.5)) * RAD;
        const lon = (-180 + (360 * (s - start[row])) / width[row]) * RAD;
        const c = Math.cos(lat);
        xs.push(c * Math.sin(lon));
        ys.push(Math.sin(lat));
        zs.push(c * Math.cos(lon));
      }
    }
    slot += run;
    isLand = !isLand;
  }
  CACHE = { x: Float32Array.from(xs), y: Float32Array.from(ys), z: Float32Array.from(zs) };
  return CACHE;
}

const BANDS = 5; // dots are sorted into this many paths by depth, brightest at the front
const SPIN = 0.052; // radians a second, left to itself

/* Where the globe sits. Its middle falls below the panel, so what shows is the crown of the
   world: a wide arc of limb with the land coming over it, rising behind the words. The tilt
   decides which latitudes ride that crown — far enough over for the continents to be the shape
   people know, rather than the rings of dots you get looking straight down on a pole. */
const CREST = 0.14; // where the top of the globe sits, as a share of the panel's height
const TILT = 34 * RAD;
const TILT_MIN = 14 * RAD;
const TILT_MAX = 74 * RAD;
/* It starts with home in the middle of the panel: turning the globe by the opposite of a place's
   longitude brings that place round to face the viewer, and here that place is Britain. */
const HOME_LON = -2;
const START = -HOME_LON * RAD;
/* How big to draw it. A narrow panel gets a globe wider than itself, cropped at both sides, so a
   phone sees the same close view of the world a desktop does rather than a small whole ball. */
const globeR = (w, h) => {
  const t = Math.min(1, Math.max(0, (w - 520) / 580));
  return Math.max(w * (0.85 - 0.43 * t), h * 0.42);
};

/* The sky. Stars thin out towards the middle of the panel, where the words are, and a couple of
   wide arcs stand off the limb to give the empty half something to hold. Both are worked out from
   a fixed seed, so the sky is the same sky on every visit. */
const STAR_AREA = 5200; // one star per this many square pixels
const seeded = (n) => () => {
  n = (n * 1664525 + 1013904223) % 4294967296;
  return n / 4294967296;
};

export function Globe() {
  const hostRef = useRef(null);
  const skyRef = useRef(null);
  const cvsRef = useRef(null);

  useEffect(() => {
    const host = hostRef.current;
    const sky = skyRef.current;
    const cvs = cvsRef.current;
    if (!host || !sky || !cvs) return;
    const sctx = sky.getContext("2d", { alpha: true });
    const ctx = cvs.getContext("2d", { alpha: true });
    if (!sctx || !ctx) return;

    const pts = land();
    const view = { w: 0, h: 0, dpr: 1, crest: CREST };

    const turn = { yaw: START, pitch: TILT, vel: 0, drag: null };
    let raf = 0;
    let last = 0;
    let live = true;

    const size = () => {
      const r = host.getBoundingClientRect();
      view.dpr = Math.min(2, window.devicePixelRatio || 1);
      view.w = Math.max(1, Math.round(r.width));
      view.h = Math.max(1, Math.round(r.height));
      for (const c of [sky, cvs]) {
        c.width = Math.round(view.w * view.dpr);
        c.height = Math.round(view.h * view.dpr);
        c.style.width = `${view.w}px`;
        c.style.height = `${view.h}px`;
      }
    };

    /* ---- the still half: sky, limb and the dark body, painted only when the size changes ---- */
    const paintSky = () => {
      const { w, h, dpr, crest } = view;
      const R = globeR(w, h);
      const cx = w / 2;
      const cy = h * crest + R;
      sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sctx.clearRect(0, 0, w, h);

      // Stars, so the empty half of the panel is sky rather than nothing. They keep away from the
      // middle, where the words are, and from the globe, which would cover them anyway.
      const rnd = seeded(20261201);
      const mid = h * crest * 0.46;
      sctx.fillStyle = "#C9D2FF";
      for (let i = 0, n = Math.round((w * h) / STAR_AREA); i < n; i++) {
        const x = rnd() * w;
        const y = rnd() * h;
        const grade = rnd();
        if (Math.hypot(x - cx, y - cy) < R + 10) continue;
        const clear = Math.min(1, Math.abs(y - mid) / (h * 0.22));
        const a = (0.12 + 0.5 * grade * grade) * (0.25 + 0.75 * clear);
        sctx.globalAlpha = a;
        const s = 0.5 + grade * 1.1;
        sctx.beginPath();
        sctx.arc(x, y, s, 0, TAU);
        sctx.fill();
      }
      sctx.globalAlpha = 1;

      // The sky around the limb: a wide bloom, then the bright edge itself.
      sctx.globalCompositeOperation = "lighter";
      const bloom = sctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 1.5);
      bloom.addColorStop(0, "rgba(104,88,210,.24)");
      bloom.addColorStop(0.3, "rgba(96,80,196,.09)");
      bloom.addColorStop(1, "rgba(96,80,196,0)");
      sctx.fillStyle = bloom;
      sctx.fillRect(0, Math.max(0, h * crest - R * 0.5), w, h);

      const rim = sctx.createRadialGradient(cx, cy, R * 0.955, cx, cy, R * 1.035);
      rim.addColorStop(0, "rgba(150,132,255,0)");
      rim.addColorStop(0.52, "rgba(186,176,255,.5)");
      rim.addColorStop(0.7, "rgba(150,134,250,.24)");
      rim.addColorStop(1, "rgba(146,130,248,0)");
      sctx.fillStyle = rim;
      sctx.fillRect(0, 0, w, h);
      sctx.globalCompositeOperation = "source-over";

      // The body of the globe, dark, with the light coming over the shoulder.
      const body = sctx.createRadialGradient(cx - R * 0.44, cy - R * 0.6, R * 0.03, cx, cy, R);
      body.addColorStop(0, "#131A3B");
      body.addColorStop(0.42, "#090D24");
      body.addColorStop(1, "#04060F");
      sctx.beginPath();
      sctx.arc(cx, cy, R, 0, TAU);
      sctx.fillStyle = body;
      sctx.fill();
    };

    /* ---- one frame: only the land moves, so only the land is redrawn ---- */
    const draw = () => {
      const { w, h, dpr, crest } = view;
      const R = globeR(w, h);
      const cx = w / 2;
      const cy = h * crest + R;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, Math.max(0, h * crest - 2), w, h);

      // The land. One pass over every dot, each one sorted into a band by how near the front it is.
      const sy = Math.sin(turn.pitch);
      const cyy = Math.cos(turn.pitch);
      const sa = Math.sin(turn.yaw);
      const ca = Math.cos(turn.yaw);
      const dot = Math.max(1.1, R * 0.0038);
      const bands = [];
      for (let b = 0; b < BANDS; b++) bands.push(new Path2D());

      const { x: px, y: py, z: pz } = pts;
      for (let i = 0; i < px.length; i++) {
        const x0 = px[i];
        const y0 = py[i];
        const z0 = pz[i];
        const x1 = x0 * ca + z0 * sa;
        const z1 = z0 * ca - x0 * sa;
        const z2 = y0 * sy + z1 * cyy;
        if (z2 <= 0.012) continue; // the far side of the world
        const y2 = y0 * cyy - z1 * sy;
        const sxp = cx + R * x1;
        if (sxp < -4 || sxp > w + 4) continue;
        const syp = cy - R * y2;
        if (syp < -4 || syp > h + 4) continue;
        const b = Math.min(BANDS - 1, (z2 * BANDS) | 0);
        const s = dot * (0.62 + 0.38 * z2);
        bands[b].rect(sxp - s, syp - s, s * 2, s * 2);
      }
      for (let b = 0; b < BANDS; b++) {
        ctx.fillStyle = `rgba(226,232,255,${(0.2 + (0.36 * b) / (BANDS - 1)).toFixed(3)})`;
        ctx.fill(bands[b]);
      }
    };

    /* ---- the loop ---- */
    const tick = (t) => {
      raf = 0;
      const dt = last ? Math.min(0.05, (t - last) / 1000) : 0;
      last = t;
      if (turn.drag) {
        // held: the hand sets the angle, nothing else moves it
      } else {
        turn.yaw += (reducedMotion() ? 0 : SPIN) * dt + turn.vel * dt;
        turn.vel *= Math.pow(0.12, dt); // the throw dies away in about a second
        if (Math.abs(turn.vel) < 0.002) turn.vel = 0;
      }
      draw();
      if (live) raf = requestAnimationFrame(tick);
    };

    const start = () => {
      if (!raf && live) {
        last = 0;
        raf = requestAnimationFrame(tick);
      }
    };
    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };

    /* ---- taking hold of it ---- */
    const down = (e) => {
      if (e.button != null && e.button !== 0) return;
      const R = globeR(view.w, view.h);
      turn.drag = { x: e.clientX, y: e.clientY, t: e.timeStamp, R };
      turn.vel = 0;
      host.classList.add("held");
      cvs.setPointerCapture?.(e.pointerId);
      start();
    };
    const move = (e) => {
      const d = turn.drag;
      if (!d) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      const k = 1.7 / d.R;
      turn.yaw += dx * k;
      turn.pitch = Math.max(TILT_MIN, Math.min(TILT_MAX, turn.pitch + dy * k * 0.6));
      const ms = Math.max(1, e.timeStamp - d.t);
      turn.vel = ((dx * k) / ms) * 1000;
      d.x = e.clientX;
      d.y = e.clientY;
      d.t = e.timeStamp;
    };
    const up = () => {
      if (!turn.drag) return;
      turn.drag = null;
      host.classList.remove("held");
      if (reducedMotion()) turn.vel = 0;
    };

    /* ---- only run while it can be seen ---- */
    const io = new IntersectionObserver(
      ([entry]) => {
        live = entry.isIntersecting && !document.hidden;
        if (live) start();
        else stop();
      },
      { threshold: 0 },
    );
    io.observe(host);

    const visibility = () => {
      live = !document.hidden;
      if (live) start();
      else stop();
    };

    const ro = new ResizeObserver(() => {
      size();
      paintSky();
      draw();
    });
    ro.observe(host);

    size();
    paintSky();
    draw();
    start();
    cvs.addEventListener("pointerdown", down);
    cvs.addEventListener("pointermove", move);
    cvs.addEventListener("pointerup", up);
    cvs.addEventListener("pointercancel", up);
    document.addEventListener("visibilitychange", visibility);

    return () => {
      stop();
      io.disconnect();
      ro.disconnect();
      cvs.removeEventListener("pointerdown", down);
      cvs.removeEventListener("pointermove", move);
      cvs.removeEventListener("pointerup", up);
      cvs.removeEventListener("pointercancel", up);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);

  return (
    <div className="globe" ref={hostRef} aria-hidden="true">
      <canvas ref={skyRef} />
      <canvas ref={cvsRef} />
    </div>
  );
}
