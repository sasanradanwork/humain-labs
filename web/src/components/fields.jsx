// Form controls for values that must come from a standard list, so the filters on the
// researchers, groups and studies pages stay consistent.
import { useEffect, useRef, useState } from "react";
import { Field } from "../lib/ui.jsx";
import { harvardAuthors } from "../lib/harvard.js";
import { COUNTRY_NAMES } from "../lib/lists.js";
import { Avatar, Flag, Icon } from "./ui.jsx";
import { S } from "../lib/store.js";
import { COVERS, coverSrc, isCover, searchCovers } from "../lib/covers.js";

export function ChoiceField({ label, name, options, required = false, defaultValue = "", hint, placeholder = "Choose from the list" }) {
  return (
    <Field label={label} required={required} hint={hint}>
      <select name={name} required={required} defaultValue={defaultValue || ""}>
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </Field>
  );
}

/**
 * The country, with its flag beside the list. A native <option> cannot carry an image,
 * so the flag of whatever is chosen is shown next to the control instead — which is also
 * how you can tell at a glance that a country you picked has a flag to draw.
 */
export function CountryField({ name = "country", label = "Country", required = false, defaultValue = "", hint }) {
  const [country, setCountry] = useState(defaultValue || "");
  return (
    <Field label={label} required={required} hint={hint}>
      <div className="withflag">
        <span className="flagbox" aria-hidden="true">
          {country ? <Flag country={country} size={16} /> : null}
        </span>
        <select name={name} required={required} value={country} onChange={(e) => setCountry(e.target.value)}>
          <option value="">Choose from the list</option>
          {COUNTRY_NAMES.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      </div>
    </Field>
  );
}

// The institution is picked from the Research Organization Registry, never typed freehand.
export function InstitutionField({ value, onFind }) {
  return (
    <Field
      label="Institution"
      required
      hint={
        <div className="counter" style={{ textAlign: "left" }}>
          {value.ror
            ? `Linked to the Research Organization Registry (ror.org/${value.ror})`
            : "Pick your institution from the Research Organization Registry, the open list of research institutions."}
        </div>
      }
    >
      <div className="withbtn">
        <input name="institution" required readOnly value={value.name} placeholder="Not chosen yet" />
        <button type="button" className="btn" onClick={onFind}>
          {value.name ? "Change" : "Choose"}
        </button>
      </div>
    </Field>
  );
}

// Each author's full name goes in its own box. Names are turned into Harvard style when saved.
export function AuthorNames({ names, onChange }) {
  const set = (i, v) => onChange(names.map((n, j) => (j === i ? v : n)));
  return (
    <div className="authors">
      {names.map((n, i) => (
        <div className="author-row" key={i}>
          <input
            value={n}
            required={i === 0}
            maxLength="120"
            placeholder="Full name, e.g. Jane Ann Smith"
            aria-label={`Author ${i + 1}, full name`}
            onChange={(e) => set(i, e.target.value)}
          />
          <button
            type="button"
            className="btn icon-btn"
            onClick={() => onChange(names.filter((_, j) => j !== i))}
            disabled={names.length === 1}
            aria-label={`Remove author ${i + 1}`}
          >
            <Icon.x />
          </button>
        </div>
      ))}
      <button type="button" className="btn" onClick={() => onChange([...names, ""])}>
        Add an author
      </button>
      <p className="small soft harvard-preview">
        <span>Saved as: </span>
        {harvardAuthors(names.map((n) => n.trim()).filter(Boolean)) || "…"}
      </p>
      <p className="small soft">A name with a particle (van, de) is easiest entered surname first: van der Berg, Jan.</p>
    </div>
  );
}

/**
 * Finding a person on the site by typing rather than scrolling.
 *
 * A dropdown of everyone registered is fine at a hundred people and useless at a thousand,
 * and it asks you to recognise a name in a list rather than simply write the one you have
 * in mind. This matches on name, institution and handle, shows a handful of the closest,
 * and is reachable from the keyboard: arrows to move, Enter to choose, Escape to drop it.
 */
export function PersonSearch({ label, placeholder = "Search by name or @handle", exclude = [], onPick, max = 6 }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const skip = new Set(exclude);
  const needle = q.trim().toLowerCase().replace(/^@/, "");
  const hits = !needle
    ? []
    : S.researchers
        .filter((o) => !skip.has(o.id))
        .filter((o) =>
          [o.name, o.institution, o.handle, o.department].some((f) => String(f || "").toLowerCase().includes(needle))
        )
        // Someone whose name starts with what was typed is almost always the one meant.
        .sort((a, b) => {
          const rank = (o) => (String(o.name || "").toLowerCase().startsWith(needle) ? 0 : 1);
          return rank(a) - rank(b) || String(a.name).localeCompare(String(b.name));
        })
        .slice(0, max);

  const choose = (o) => {
    if (!o) return;
    onPick(o);
    setQ("");
    setOpen(false);
    setCursor(0);
  };

  return (
    <Field label={label}>
      <div className="psearch">
        <input
          value={q}
          maxLength="80"
          placeholder={placeholder}
          autoComplete="off"
          role="combobox"
          aria-expanded={open && hits.length > 0}
          aria-autocomplete="list"
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            setCursor(0);
          }}
          onFocus={() => setOpen(true)}
          // A click on a result would otherwise be lost to the blur that precedes it.
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setOpen(true);
              setCursor((c) => (hits.length ? (c + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length : 0));
            } else if (e.key === "Enter") {
              // Enter would otherwise submit the whole profile form.
              e.preventDefault();
              choose(hits[cursor]);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
        />
        {open && needle && (
          <ul className="psearch-list" role="listbox">
            {hits.map((o, i) => (
              <li key={o.id}>
                <button
                  type="button"
                  className={i === cursor ? "on" : undefined}
                  role="option"
                  aria-selected={i === cursor}
                  onMouseEnter={() => setCursor(i)}
                  onClick={() => choose(o)}
                >
                  <Avatar name={o.name} size={28} />
                  <span className="psearch-who">
                    <strong>{o.name}</strong>
                    <span className="small soft">
                      {o.handle ? "@" + o.handle : ""}
                      {o.handle && o.institution ? " · " : ""}
                      {o.institution}
                    </span>
                  </span>
                </button>
              </li>
            ))}
            {!hits.length && <li className="psearch-none">Nobody here matches that. They need a profile before you can add them.</li>}
          </ul>
        )}
      </div>
    </Field>
  );
}

/**
 * Picking a research group by typing its name, rather than opening a list of them.
 *
 * A dropdown is fine for a handful and tiring for a lab that runs twenty; the search
 * reads the same either way. One group is chosen at a time, so the chosen one replaces
 * the search box and the hidden input is what the form actually submits — the field
 * behaves like the <select> it replaces as far as the form is concerned.
 */
export function GroupSearch({ label = "Research group", name = "groupId", groups, defaultValue = "", hint, placeholder = "Search your groups by name" }) {
  const [picked, setPicked] = useState(() => groups.find((g) => g.id === defaultValue) || null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const needle = q.trim().toLowerCase();
  const hits = (needle ? groups.filter((g) => [g.name, g.institution, g.field].some((f) => String(f || "").toLowerCase().includes(needle))) : groups)
    .sort((a, b) => {
      const rank = (g) => (String(g.name || "").toLowerCase().startsWith(needle) ? 0 : 1);
      return rank(a) - rank(b) || String(a.name).localeCompare(String(b.name));
    })
    .slice(0, 6);

  const choose = (g) => {
    setPicked(g || null);
    setQ("");
    setOpen(false);
    setCursor(0);
  };

  return (
    <Field label={label} hint={hint}>
      <input type="hidden" name={name} value={picked ? picked.id : ""} />
      {picked ? (
        <div className="gpick">
          <span className="gpick-who">
            <strong>{picked.name}</strong>
            <span className="small soft">{picked.institution}</span>
          </span>
          <button type="button" className="link small" onClick={() => choose(null)}>
            Change
          </button>
        </div>
      ) : (
        <div className="psearch">
          <input
            value={q}
            maxLength="80"
            placeholder={groups.length ? placeholder : "You're not in any groups yet"}
            autoComplete="off"
            role="combobox"
            aria-expanded={open && hits.length > 0}
            aria-autocomplete="list"
            disabled={!groups.length}
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
              setCursor(0);
            }}
            onFocus={() => setOpen(true)}
            // A click on a result would otherwise be lost to the blur that precedes it.
            onBlur={() => setTimeout(() => setOpen(false), 120)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setOpen(true);
                setCursor((c) => (hits.length ? (c + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length : 0));
              } else if (e.key === "Enter") {
                // Enter would otherwise submit the whole study form.
                e.preventDefault();
                choose(hits[cursor]);
              } else if (e.key === "Escape") {
                setOpen(false);
              }
            }}
          />
          {open && hits.length > 0 && (
            <ul className="psearch-list" role="listbox">
              {hits.map((g, i) => (
                <li key={g.id}>
                  <button
                    type="button"
                    className={i === cursor ? "on" : undefined}
                    role="option"
                    aria-selected={i === cursor}
                    onMouseEnter={() => setCursor(i)}
                    onClick={() => choose(g)}
                  >
                    <span className="psearch-who">
                      <strong>{g.name}</strong>
                      <span className="small soft">{g.institution}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {open && needle && !hits.length && (
            <ul className="psearch-list">
              <li className="psearch-none">No group of yours matches that.</li>
            </ul>
          )}
        </div>
      )}
    </Field>
  );
}

/**
 * Choosing the picture that goes on a study's card.
 *
 * A search rather than a wall of thumbnails, because the set will grow and a grid of
 * sixty is worse than a box you type two words into. The tags on each picture are written
 * to match what a researcher would actually type — a study about remote work finds the
 * network photograph through "online" and "internet", not through "cables".
 *
 * Nothing is required. A study with no picture keeps the generated pattern the cards have
 * always drawn, which is why "No picture" is an option rather than an empty state.
 */
export function CoverSearch({ name = "cover", defaultValue = "", label = "Card picture", hint, field = "" }) {
  const [picked, setPicked] = useState(defaultValue && isCover(defaultValue) ? defaultValue : "");
  const [q, setQ] = useState("");
  // Before anything is typed, the study's own discipline does the searching: every
  // discipline on the platform matches at least one picture, so opening the field already
  // shows something plausible rather than the same first six every time.
  const [suggest, setSuggest] = useState(field);
  const box = useRef(null);

  // The discipline is a plain <select> further up the same form rather than state shared
  // with this field, so the suggestion follows it by listening to the form itself. If the
  // select is ever not there, nothing listens and the picker just shows the first few.
  useEffect(() => {
    const form = box.current && box.current.closest("form");
    const sel = form && form.querySelector('select[name="field"]');
    if (!sel) return;
    const sync = () => setSuggest(sel.value || "");
    sync();
    sel.addEventListener("change", sync);
    return () => sel.removeEventListener("change", sync);
  }, []);
  const chosen = picked ? COVERS.find((c) => c.id === picked) : null;
  // The one in use is always on screen, pinned first, even when the current search does
  // not match it — otherwise typing a new word hides what you picked and the only way
  // back to it is to remember what you searched for.
  const found = searchCovers(q.trim() || suggest, 6).filter((c) => c.id !== picked);
  const hits = chosen ? [chosen, ...found].slice(0, 6) : found;

  return (
    <Field label={label} hint={hint}>
      <input type="hidden" name={name} value={picked} />
      <div className="cpick">
        <div className="cpick-search" ref={box}>
          <Icon.search />
          <input
            value={q}
            maxLength="60"
            placeholder="Search pictures — try “ai”, “lab”, “online”"
            aria-label="Search the pictures"
            autoComplete="off"
            // Enter would otherwise submit the whole study form.
            onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

        {hits.length === 0 ? (
          <p className="cpick-none small soft">Nothing matches that. Try a broader word, or leave the picture out.</p>
        ) : (
          <ul className="cpick-grid">
            {hits.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className={"cpick-opt" + (picked === c.id ? " on" : "")}
                  aria-pressed={picked === c.id}
                  // Picking the one already picked takes it off again.
                  onClick={() => setPicked(picked === c.id ? "" : c.id)}
                >
                  <img src={coverSrc(c.id)} alt="" loading="lazy" />
                  <span>{c.label}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        <p className="cpick-say small soft" aria-live="polite">
          {!chosen && !q.trim() && suggest ? (
            <>Suggested for {suggest}. Search to see the rest.</>
          ) : chosen ? (
            <>
              Using <strong>{chosen.label}</strong>. <button type="button" className="link" onClick={() => setPicked("")}>Use the pattern instead</button>
            </>
          ) : (
            "No picture chosen — the card will draw its usual pattern."
          )}
        </p>
      </div>
    </Field>
  );
}

/**
 * A field holding several answers from a known list.
 *
 * Each chosen value gets its own hidden input under the same name, which is how a
 * plain form carries a list; the form reader collects repeated names back into one.
 * With `search`, the options are filtered as you type rather than all shown at once —
 * forty languages is a wall, six kinds of employment is not.
 */
export function MultiPick({ label, name, options, defaultValue = [], hint, search, placeholder }) {
  const [chosen, setChosen] = useState(() => options.filter((o) => (defaultValue || []).includes(o)));
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const rest = options.filter((o) => !chosen.includes(o));
  const shown = search ? (needle ? rest.filter((o) => o.toLowerCase().includes(needle)).slice(0, 8) : []) : rest;

  return (
    <Field label={label} hint={hint}>
      <div className="mpick">
        {chosen.map((o) => (
          <span key={o} className="mpick-on">
            {o}
            <button type="button" aria-label={`Remove ${o}`} onClick={() => setChosen(chosen.filter((x) => x !== o))}>
              <Icon.x />
            </button>
            <input type="hidden" name={name} value={o} />
          </span>
        ))}
        {search && (
          <input
            className="mpick-q"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={chosen.length ? "Add another" : placeholder || "Type to search"}
            aria-label={`Search ${label.toLowerCase()}`}
          />
        )}
        {shown.map((o) => (
          <button
            key={o}
            type="button"
            className="mpick-off"
            onClick={() => {
              setChosen([...chosen, o]);
              setQ("");
            }}
          >
            {o}
          </button>
        ))}
      </div>
    </Field>
  );
}
