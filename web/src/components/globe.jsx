/**
 * The globe behind the home page's opening words.
 *
 * The world as a scatter of light on a dark sphere: a particle for each patch of land, none on
 * the water, with the sun catching the rim so the horizon reads as a thin bright line with the
 * atmosphere bleeding either side of it. It turns on its own, slowly, opens facing Britain, and
 * anyone can take hold of it and spin it — the cursor changes to a hand over it to say so.
 *
 * It is a canvas rather than SVG because every particle moves on every frame; tens of thousands
 * of elements in the document would not hold sixty frames a second. The sky, the rim and the
 * body never move, so they are painted once onto their own canvas underneath and left alone;
 * only the particles are redrawn, gathered into a few paths by size so a frame costs a handful
 * of fills rather than thousands.
 */
import { useEffect, useRef } from "react";
import { RUNS, STEP } from "../data/land.js";
import { reducedMotion } from "../lib/ui.jsx";

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;

/** The land grid, as one unit vector per land cell. Done once, kept for every later mount. */
let CACHE = null;
function land() {
  if (CACHE) return CACHE;
  const bytes = atob(RUNS);
  const rows = Math.round(180 / STEP);

  // How many cells each row holds, and where each row starts in the run.
  const width = new Int32Array(rows);
  const first = new Int32Array(rows + 1);
  for (let r = 0; r < rows; r++) {
    const lat = -90 + STEP * (r + 0.5);
    width[r] = Math.max(1, Math.round((360 * Math.cos(lat * RAD)) / STEP));
    first[r + 1] = first[r] + width[r];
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
        const t = slot + k;
        while (row + 1 < rows && t >= first[row + 1]) row++;
        const lat = (-90 + STEP * (row + 0.5)) * RAD;
        const lon = (-180 + (360 * (t - first[row])) / width[row]) * RAD;
        const c = Math.cos(lat);
        xs.push(c * Math.sin(lon));
        ys.push(Math.sin(lat));
        zs.push(c * Math.cos(lon));
      }
    }
    slot += run;
    isLand = !isLand;
  }

  // A fixed scatter: which cells carry a particle, how big it is, and where it sits inside its
  // cell. Worked out from the cell's number, so the world is the same world on every visit.
  const n = xs.length;
  const grade = new Float32Array(n);
  const jx = new Float32Array(n);
  const jy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const hash = Math.imul(i + 1, 2654435761) >>> 0;
    grade[i] = ((hash >>> 8) & 1023) / 1023;
    jx[i] = (((hash >>> 18) & 255) / 255 - 0.5) * 1.6;
    jy[i] = ((hash & 255) / 255 - 0.5) * 1.6;
  }
  CACHE = { x: Float32Array.from(xs), y: Float32Array.from(ys), z: Float32Array.from(zs), grade, jx, jy, n };
  return CACHE;
}

const SPIN = 0.052; // radians a second, left to itself

/* Where the globe sits. Its middle falls below the panel, so what shows is the crown of the
   world under a long shallow arc of horizon. The tilt decides which latitudes ride that crown. */
const CREST = 0.14; // where the top of the globe sits, as a share of the panel's height
const TILT = 19 * RAD;
const TILT_MIN = 8 * RAD;
const TILT_MAX = 74 * RAD;
/* It starts with home in the middle of the panel: turning the globe by the opposite of a place's
   longitude brings that place round to face the viewer, and here that place is Britain. */
const HOME_LON = -2;
const START = -HOME_LON * RAD;

/** How big to draw it. A narrow panel gets a globe wider than itself, cropped at both sides, so a
    phone sees the same close view of the world a desktop does rather than a small whole ball. */
const globeR = (w, h) => {
  const t = Math.min(1, Math.max(0, (w - 520) / 580));
  return Math.max(w * (0.85 - 0.43 * t), h * 0.42);
};

const SIZES = 4; // particles are gathered into this many paths by size
const KEEP = 0.5; // the share of land cells that carry a particle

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

    /* ---- the still half: the dark body and the lit horizon, painted only on a resize ---- */
    const paintSky = () => {
      const { w, h, dpr, crest } = view;
      const R = globeR(w, h);
      const cx = w / 2;
      const cy = h * crest + R;
      sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sctx.clearRect(0, 0, w, h);

      // The body: all but black, carrying the navy the rest of the site is built on.
      const body = sctx.createRadialGradient(cx, cy - R * 0.5, R * 0.05, cx, cy, R);
      body.addColorStop(0, "#070B1C");
      body.addColorStop(0.6, "#03050E");
      body.addColorStop(1, "#010208");
      sctx.beginPath();
      sctx.arc(cx, cy, R, 0, TAU);
      sctx.fillStyle = body;
      sctx.fill();

      // Arcs standing off the globe. Each one touches the crown and curves away from it, so
      // they gather at the top of the world and fan out across the empty corners.
      sctx.globalCompositeOperation = "lighter";
      sctx.lineWidth = Math.max(0.8, R * 0.0011);
      const tx = cx;
      const ty = cy - R; // where they all meet
      for (const [k, a] of [
        [0.34, 0.2],
        [0.62, 0.17],
        [1.15, 0.15],
        [2.3, 0.12],
        [4.8, 0.1],
        [11, 0.08],
      ]) {
        const rho = R * k;
        sctx.beginPath();
        sctx.arc(tx, ty - rho, rho, 0, TAU);
        sctx.strokeStyle = `rgba(147,165,255,${a})`;
        sctx.stroke();
      }

      // The horizon: a thin bright line with the atmosphere bleeding either side of it.
      const air = sctx.createRadialGradient(cx, cy, R * 0.55, cx, cy, R * 1.42);
      air.addColorStop(0, "rgba(28,40,120,0)");
      air.addColorStop(0.34, "rgba(40,54,140,.16)");
      air.addColorStop(0.49, "rgba(96,114,224,.42)");
      air.addColorStop(0.516, "rgba(201,210,255,.62)");
      air.addColorStop(0.55, "rgba(110,128,236,.34)");
      air.addColorStop(0.68, "rgba(60,76,180,.14)");
      air.addColorStop(1, "rgba(38,50,140,0)");
      sctx.fillStyle = air;
      sctx.fillRect(0, 0, w, h);
      sctx.globalCompositeOperation = "source-over";
    };

    /* ---- one frame: only the land moves, so only the land is redrawn ---- */
    const draw = () => {
      const { w, h, dpr, crest } = view;
      const R = globeR(w, h);
      const cx = w / 2;
      const cy = h * crest + R;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, Math.max(0, h * crest - 2), w, h);

      const sy = Math.sin(turn.pitch);
      const cyy = Math.cos(turn.pitch);
      const sa = Math.sin(turn.yaw);
      const ca = Math.cos(turn.yaw);
      const unit = Math.max(0.5, R * STEP * RAD * 0.5);

      // Particles are sorted into paths by how near the horizon they lie, and each path is
      // filled once: light gathers at the rim, so the land there is bright and the land in the
      // middle of the disc is barely there. Size is the particle's own, settled in advance.
      const paths = [];
      for (let s = 0; s < SIZES; s++) paths.push(new Path2D());
      const { x: px, y: py, z: pz, grade, jx, jy, n } = pts;
      for (let i = 0; i < n; i++) {
        const g = grade[i];
        if (g > KEEP) continue;
        const x0 = px[i];
        const y0 = py[i];
        const z0 = pz[i];
        const x1 = x0 * ca + z0 * sa;
        const z1 = z0 * ca - x0 * sa;
        const z2 = y0 * sy + z1 * cyy;
        if (z2 <= 0) continue; // the far side of the world
        const sxp = cx + R * x1 + jx[i] * unit;
        if (sxp < -4 || sxp > w + 4) continue;
        const syp = cy - R * (y0 * cyy - z1 * sy) + jy[i] * unit;
        if (syp < -4 || syp > h + 4) continue;
        const t = g / KEEP;
        const dx = (sxp - cx) / R;
        const dy = (syp - cy) / R;
        const d = Math.min(1, Math.sqrt(dx * dx + dy * dy));
        const s = Math.min(SIZES - 1, (d * d * d * SIZES) | 0);
        const rad = unit * (0.22 + 0.58 * t * t);
        // Below about a pixel a square and a circle are the same handful of pixels, and squares
        // are far cheaper to lay down, so only the few large particles are drawn round.
        if (rad < 1.1) paths[s].rect(sxp - rad, syp - rad, rad * 2, rad * 2);
        else {
          paths[s].moveTo(sxp + rad, syp);
          paths[s].arc(sxp, syp, rad, 0, TAU);
        }
      }
      for (let s = 0; s < SIZES; s++) {
        ctx.fillStyle = `rgba(205,214,252,${(0.1 + (0.46 * s) / (SIZES - 1)).toFixed(3)})`;
        ctx.fill(paths[s]);
      }
    };

    /* ---- the loop ---- */
    const tick = (t) => {
      raf = 0;
      const dt = last ? Math.min(0.05, (t - last) / 1000) : 0;
      last = t;
      if (!turn.drag) {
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
      turn.drag = { x: e.clientX, y: e.clientY, t: e.timeStamp, R: globeR(view.w, view.h) };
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
