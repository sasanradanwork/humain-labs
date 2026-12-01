/**
 * The drawing beside each step on the home page.
 *
 * Eight small pictures, one for every step on either side, drawn in the accent colour of
 * the side you are on. They are line work rather than illustration: the same weight of
 * stroke as the rest of the page, over the faint field of dots the hero uses, so the panel
 * gains a picture without gaining a style of its own.
 *
 * Every stroke carries pathLength="1", which lets one rule draw any shape: the dash is the
 * whole path, and the offset runs from one to zero. The `--d` on an element staggers it, so
 * a picture assembles in the order a person would draw it.
 */

/** The field of dots behind each drawing, same spacing throughout. */
const Field = () => {
  const dots = [];
  for (let x = 16; x <= 144; x += 32) for (let y = 16; y <= 144; y += 32) dots.push(<circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" />);
  return (
    <g className="fld" aria-hidden="true">
      {dots}
    </g>
  );
};

/** A five-pointed star, worked out rather than guessed at by hand. */
const star = (cx, cy, R, r) => {
  let d = "";
  for (let k = 0; k < 10; k++) {
    const a = (-90 + k * 36) * (Math.PI / 180);
    const rad = k % 2 ? r : R;
    d += `${k ? "L" : "M"}${(cx + rad * Math.cos(a)).toFixed(1)} ${(cy + rad * Math.sin(a)).toFixed(1)}`;
  }
  return d + "Z";
};

/** A stroke that draws itself, in order. */
const D = ({ d, i = 0, ...rest }) => <path className="dr" style={{ "--d": i }} pathLength="1" d={d} {...rest} />;
const C = ({ i = 0, ...rest }) => <circle className="dr" style={{ "--d": i }} pathLength="1" {...rest} />;
const Dot = ({ i = 0, ...rest }) => <circle className="pop" style={{ "--d": i }} {...rest} />;

const ART = {
  take: [
    // Find a study: a call to look through, and the glass you look with.
    (
      <>
        <D d="M26 30h66a8 8 0 0 1 8 8v74a8 8 0 0 1-8 8H26a8 8 0 0 1-8-8V38a8 8 0 0 1 8-8Z" />
        <D d="M34 52h38" i={1} />
        <D d="M34 68h50" i={1.4} />
        <D d="M34 84h26" i={1.8} />
        <C cx="108" cy="100" r="26" i={2.4} />
        <D d="M127 119 142 134" i={3} />
      </>
    ),
    // Check who it is for: one person measured against what the study asks.
    (
      <>
        <C cx="50" cy="48" r="17" />
        <D d="M22 108a28 28 0 0 1 56 0" i={0.8} />
        <D d="M96 46l9 9 19-21" i={1.6} />
        <D d="M96 86l9 9 19-21" i={2.1} />
        <D d="M96 126l9 9 19-21" i={2.6} />
      </>
    ),
    // Apply in a few taps: a form already filled, and the tap that sends it.
    (
      <>
        <D d="M30 20h74a8 8 0 0 1 8 8v88a8 8 0 0 1-8 8H30a8 8 0 0 1-8-8V28a8 8 0 0 1 8-8Z" />
        <D d="M38 48h44" i={1} />
        <D d="M38 66h58" i={1.4} />
        <D d="M38 92h34a9 9 0 0 1 0 18H38a9 9 0 0 1 0-18Z" i={1.9} />
        <C cx="116" cy="118" r="14" i={2.6} />
        <C cx="116" cy="118" r="25" i={3} opacity=".45" />
        <Dot cx="116" cy="118" r="5" i={3.4} />
      </>
    ),
    // Take part, get paid: the reward, counted out.
    (
      <>
        <D d="M104 44a34 34 0 0 1 0 68" i={0.4} opacity=".5" />
        <C cx="66" cy="78" r="34" />
        <D d="M52 78l11 11 21-25" i={1.4} />
        <Dot cx="124" cy="40" r="3" i={2} />
        <Dot cx="136" cy="62" r="2.2" i={2.3} />
        <Dot cx="118" cy="120" r="2.6" i={2.6} />
      </>
    ),
  ],
  run: [
    // Prove who you are: the badge, and what earns it.
    (
      <>
        <D d="M80 18l44 17v38c0 33-22 54-44 63-22-9-44-30-44-63V35l44-17Z" />
        <D d="M60 78l14 14 28-32" i={1.4} />
        <Dot cx="30" cy="30" r="2.4" i={2.2} />
        <Dot cx="132" cy="120" r="2.4" i={2.4} />
      </>
    ),
    // Post and fund it: the call, with the money set aside behind it.
    (
      <>
        <D d="M26 18h58a8 8 0 0 1 8 8v76a8 8 0 0 1-8 8H26a8 8 0 0 1-8-8V26a8 8 0 0 1 8-8Z" />
        <D d="M34 44h42" i={1} />
        <D d="M34 62h34" i={1.4} />
        <D d="M34 80h24" i={1.8} />
        <C cx="110" cy="112" r="24" i={2.4} />
        <D d="M117 104a7 7 0 0 0-12 5v15" i={3} />
        <D d="M101 124h17" i={3.3} />
        <D d="M101 115h11" i={3.5} />
      </>
    ),
    // Pick your participants: everyone who applied, and the one you choose.
    (
      <>
        <Dot cx="38" cy="38" r="7" i={0.2} />
        <Dot cx="118" cy="34" r="7" i={0.5} />
        <Dot cx="30" cy="108" r="7" i={0.8} />
        <Dot cx="124" cy="112" r="7" i={1.1} />
        <C cx="78" cy="74" r="20" i={1.5} />
        <C cx="78" cy="74" r="32" i={2} opacity=".4" />
        <D d="M68 74l8 8 15-17" i={2.5} />
      </>
    ),
    // Run it and rate: the session done, and the mark that follows it.
    (
      <>
        <D d="M34 24h72a8 8 0 0 1 8 8v58a8 8 0 0 1-8 8H34a8 8 0 0 1-8-8V32a8 8 0 0 1 8-8Z" />
        <D d="M56 58l12 12 24-26" i={1.2} />
        <D d={star(42, 126, 15, 6)} i={2} />
        <D d={star(80, 126, 15, 6)} i={2.3} />
        <D d={star(118, 126, 15, 6)} i={2.6} />
      </>
    ),
  ],
};

/** The picture for the step being read. It redraws whenever that changes. */
export function StepArt({ side, step }) {
  return (
    <svg
      className="ways-art"
      key={`${side}-${step}`}
      viewBox="0 0 160 160"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <Field />
      {ART[side][step]}
    </svg>
  );
}
