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

  CACHE = { x: Float32Array.from(xs), y: Float32Array.from(ys), z: Float32Array.from(zs), n: xs.length };
  return CACHE;
}

const SPIN = -0.052; // radians a second, left to itself; negative carries the land west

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
  return Math.max(w * (0.68 - 0.26 * t), h * 0.42);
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

    /* ---- the still half: the dark body and the lit horizon, painted only on a resize ---- */
    const paintSky = () => {
      const { w, h, dpr, crest } = view;
      const R = globeR(w, h);
      const cx = w / 2;
      const cy = h * crest + R;
      sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sctx.clearRect(0, 0, w, h);

      // The body: one flat, near-black disc.
      sctx.beginPath();
      sctx.arc(cx, cy, R, 0, TAU);
      sctx.fillStyle = "#04060F";
      sctx.fill();

      // The horizon: one hairline of light with a short, tight glow and nothing beyond it.
      sctx.globalCompositeOperation = "lighter";
      const air = sctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 1.1);
      air.addColorStop(0, "rgba(40,54,140,0)");
      air.addColorStop(0.42, "rgba(96,114,224,.2)");
      air.addColorStop(0.5, "rgba(206,214,255,.8)");
      air.addColorStop(0.58, "rgba(110,128,236,.22)");
      air.addColorStop(1, "rgba(60,76,180,0)");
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
      const dot = Math.max(0.6, R * STEP * RAD * 0.34);

      // One dot per patch of land, every one the same: an even matrix rather than a scatter, so
      // the shape of a coast comes from where the dots are and not from how they are drawn.
      const path = new Path2D();
      const { x: px, y: py, z: pz, n } = pts;
      for (let i = 0; i < n; i++) {
        const x0 = px[i];
        const y0 = py[i];
        const z0 = pz[i];
        const x1 = x0 * ca + z0 * sa;
        const z1 = z0 * ca - x0 * sa;
        if (y0 * sy + z1 * cyy <= 0) continue; // the far side of the world
        const sxp = cx + R * x1;
        if (sxp < -4 || sxp > w + 4) continue;
        const syp = cy - R * (y0 * cyy - z1 * sy);
        if (syp < -4 || syp > h + 4) continue;
        path.rect(sxp - dot, syp - dot, dot * 2, dot * 2);
      }
      ctx.fillStyle = "rgba(170,184,236,.5)";
      ctx.fill(path);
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
