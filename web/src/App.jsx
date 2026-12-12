import { useCallback, useEffect, useMemo, useState } from "react";
import { Avatar, Icon, Logo } from "./components/ui.jsx";
import { ApplyModal, ConfirmModal, RateModal, RorModal, ScholarModal, VerifyModal } from "./components/modals.jsx";
import { About, Auth, Help, Home, MyApplications, Reach, Studies } from "./pages/public.jsx";
import { GroupEditor, GroupPage, Groups, ManageStudy, ProfileEditor, Researchers, StudyEditor, groupByRef } from "./pages/researcher.jsx";
import { Leaderboard, ResearcherPage, researcherByRef } from "./pages/researcherpage.jsx";
import { AUTH, S, byId, role, useStore } from "./lib/store.js";
import { fallbackBackend, pickBackend, setToaster } from "./lib/backends.js";
import { UIProvider, navigate, useRoute, useTheme } from "./lib/ui.jsx";
import { appCount, canEditGroup } from "./lib/store.js";
import { usePhoto } from "./lib/photos.js";
import { plural } from "./lib/util.js";
import { SITE } from "./lib/site.js";
import { Privacy, Terms } from "./pages/legal.jsx";
import { Status } from "./pages/status.jsx";
import { CookieButton } from "./components/cookies.jsx";
import { Notifications } from "./components/notifications.jsx";
import { ParticipantProfile } from "./pages/participant.jsx";
import { IdGate } from "./components/idcheck.jsx";

// Researchers and participants see different parts of the site.
/**
 * What the account holds, for the badge beside the name. An account that has been signed
 * in to but not set up holds nothing yet, and calling it a participant is how someone who
 * deleted one and came back to register as a researcher ends up thinking it didn't work.
 */
const accountTag = () => (AUTH.researcher ? "Researcher" : AUTH.participant ? "Participant" : null);

const NAV = {
  guest: [["home", "Home"], ["studies", "Studies"], ["researchers", "Researchers"], ["groups", "Groups"], ["reach", "Reach"]],
  participant: [["home", "Home"], ["studies", "Studies"], ["researchers", "Researchers"], ["groups", "Groups"], ["reach", "Reach"], ["mine", "Applications"]],
  researcher: [["home", "Home"], ["studies", "Studies"], ["researchers", "Researchers"], ["groups", "Groups"], ["reach", "Reach"]],
};
const TITLES = {
  about: "About", auth: "Sign in or register", home: "Research needs people", studies: "Open studies", researchers: "Researchers",
  groups: "Research groups", reach: "Global reach", mine: "Your applications", profile: "Your profile",
  terms: "Terms and conditions", privacy: "Privacy policy", participant: "Your details", status: "Status",
  help: "Help and contact",
};
const PAGES = new Set(Object.keys(TITLES));

const MenuGlyph = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M4 7h16M4 12h16M4 17h16" />
  </svg>
);
const CloseGlyph = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export default function App() {
  useStore();
  const route = useRoute();
  const { dark, toggle } = useTheme();
  const [backend, setBackend] = useState(null);
  const [toastMsg, setToastMsg] = useState("");
  const [modal, setModal] = useState(null);
  const [afterAuth, setAfterAuth] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // Your own face in the header, once you have one on your profile.
  const myPhoto = usePhoto(AUTH.researcher, backend);
  const [filters, setFilters] = useState({
    studies: { q: "", field: "", country: "", format: "", sort: "" },
    researchers: { q: "", discipline: "", field: "", country: "", institution: "", verified: false },
    groups: { q: "", field: "", country: "", looking: "", open: false },
  });

  const toast = useCallback((message) => {
    setToastMsg(message);
    setTimeout(() => setToastMsg((m) => (m === message ? "" : m)), 4200);
  }, []);
  useEffect(() => setToaster(toast), [toast]);

  useEffect(() => {
    let live = true;
    (async () => {
      let b;
      try {
        b = await pickBackend();
        await b.init();
      } catch (e) {
        console.error(e);
        b = fallbackBackend();
        await b.init();
        toast("Couldn't reach the server, so you're seeing demo data.");
      }
      if (live) setBackend(b);
    })();
    return () => {
      live = false;
    };
  }, [toast]);

  const closeModal = useCallback(() => setModal(null), []);
  // Anything that needs a yes before it happens asks through here, so a component deep
  // in a page can put the same question up without a handler threaded down to it.
  const confirm = useCallback((opts) => setModal({ kind: "confirm", ...opts }), []);
  const openAuth = (mode) => {
    setMenuOpen(false);
    setAfterAuth({ hash: location.hash || "#/" });
    navigate(`#/auth?mode=${mode}&as=participant`);
  };

  // The phone menu closes when the page changes and on Escape.
  useEffect(() => setMenuOpen(false), [route.page, route.id]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);
  const requireLogin = useCallback(
    (then) => {
      if (AUTH.user) return then();
      setAfterAuth({ hash: location.hash || "#/", then });
      navigate("#/auth?mode=signin&as=participant");
    },
    []
  );
  const onApply = useCallback((study) => requireLogin(() => setModal({ kind: "apply", study })), [requireLogin]);
  const onNewStudy = useCallback(() => {
    if (AUTH.researcher?.verified && AUTH.researcher?.idVerified) navigate("#/studies/new");
    else setModal({ kind: "verify" });
  }, []);
  const onEditStudy = useCallback((s) => navigate(`#/studies/${encodeURIComponent(s.id)}/edit`), []);
  const onRate = useCallback((a, s) => setModal({ kind: "rate", app: a, study: s }), []);
  const onDeleteStudy = useCallback(
    (s) =>
      setModal({
        kind: "confirm",
        title: "Remove this study?",
        text: `\u201c${s.title}\u201d will be taken down and its ${plural(appCount(s.id), "application", "applications")} deleted. This can't be undone.`,
        label: "Remove study",
        onConfirm: async () => {
          await backend.deleteStudy(s.id);
          toast("Study removed.");
          navigate("#/studies");
        },
      }),
    [backend, toast]
  );
  const onWithdraw = useCallback(
    (app, study) =>
      setModal({
        kind: "confirm",
        title: "Withdraw from this study?",
        text: `You won't be contacted about “${study.title}”, and you can't apply to it again afterwards.`,
        label: "Withdraw",
        onConfirm: async () => {
          await backend.withdraw(app.id);
          toast("You've withdrawn from the study.");
        },
      }),
    [backend, toast]
  );

  const setPageFilters = (page) => (next) => setFilters((f) => ({ ...f, [page]: next }));

  useEffect(() => {
    const name =
      route.page === "groups" && route.id && route.id !== "new" && route.sub !== "edit"
        ? groupByRef(route.id)?.name || "Research group"
        : route.page === "researchers" && route.id && route.id !== "leaderboard"
        ? researcherByRef(route.id)?.name || "Researcher"
        : route.page === "researchers" && route.id === "leaderboard"
        ? "Leaderboard"
        : TITLES[route.page];
    document.title = `${name} · HumAIn Labs`;
    document.body.classList.toggle("on-home", route.page === "home");
    // Pages that open on a full-width photograph start against the header rather than
    // below the usual band of padding, as the home page does.
    // Only the directories themselves open on a picture, not a single researcher's page.
    document.body.classList.toggle("on-hero", ["help", "studies", "researchers", "groups"].includes(route.page) && !route.id);
    document.body.classList.toggle("on-status", route.page === "status" && !route.id);
    document.body.dataset.role = role();
  }, [route, backend, AUTH.researcher]);

  useEffect(() => {
    if (backend && !PAGES.has(route.page)) navigate("#/studies");
  }, [route.page, backend]);

  // After registering, a participant without details is invited to set them up once.
  // It's a dismissible banner on participant pages, so researchers setting up a profile aren't interrupted.
  const [bannerGone, setBannerGone] = useState(() => {
    try {
      return sessionStorage.getItem("participant-banner") === "gone";
    } catch (e) {
      return false;
    }
  });
  const showSetupBanner =
    !!backend && !!AUTH.user && !AUTH.researcher && !AUTH.participant && !bannerGone && ["home", "studies", "reach", "mine"].includes(route.page);

  const ui = useMemo(() => ({ backend, toast, closeModal, confirm }), [backend, toast, closeModal, confirm]);
  const navPage = route.page;

  let body = null;
  if (!backend) body = <div className="loading" style={{ padding: "80px 0" }}>Loading…</div>;
  else
    switch (route.page) {
      case "home":
        body = <Home onApply={onApply} setStudyQuery={(q) => setPageFilters("studies")({ ...filters.studies, q })} />;
        break;
      case "studies":
        body =
          route.id === "new" || route.sub === "edit" ? (
            <StudyEditor route={route} onDelete={onDeleteStudy} />
          ) : route.id ? (
          <ManageStudy route={route} onEditStudy={onEditStudy} onDeleteStudy={onDeleteStudy} onRate={onRate} />
        ) : (
          <Studies
            filters={filters.studies}
            setFilters={setPageFilters("studies")}
            onApply={onApply}
            onNewStudy={onNewStudy}
            onVerify={() => setModal({ kind: "verify" })}
          />
        );
        break;
      case "researchers":
        body =
          route.id === "leaderboard" ? (
            <Leaderboard />
          ) : route.id ? (
            <ResearcherPage id={route.id} />
          ) : (
            <Researchers filters={filters.researchers} setFilters={setPageFilters("researchers")} />
          );
        break;
      case "groups":
        body =
          route.id === "new" || route.sub === "edit" ? (
            <GroupEditor
              route={route}
              onRor={(seed, onPick) => setModal({ kind: "ror", seed, onPick })}
              onDelete={(g) =>
                setModal({
                  kind: "confirm",
                  title: "Delete this group?",
                  text: `The page for ${g.name} will be removed. Studies linked to it stay open. This can't be undone.`,
                  label: "Delete group",
                  onConfirm: async () => {
                    await backend.deleteGroup(g.id);
                    toast("Group deleted.");
                    navigate("#/profile");
                  },
                })
              }
            />
          ) : route.id ? (
            <GroupPage route={route} onApply={onApply} />
          ) : (
            <Groups filters={filters.groups} setFilters={setPageFilters("groups")} />
          );
        break;
      case "reach":
        body = <Reach dark={dark} />;
        break;
      case "mine":
        body = <MyApplications onWithdraw={onWithdraw} />;
        break;
      case "participant":
        body = (
          <ParticipantProfile
            onDelete={() =>
              setModal({
                kind: "confirm",
                title: "Delete your profile?",
                text:
                  "Everything we hold for you goes: your details, every study application you've made, and your votes on what gets built next. " +
                  "You'll be signed out. This can't be undone.",
                label: "Delete my profile",
                onConfirm: async () => {
                  await backend.deleteParticipant();
                  // Nothing of theirs is left to come back to, so end the session on the
                  // page they'd start from again rather than on an empty profile.
                  backend.signOut("#/auth");
                },
              })
            }
          />
        );
        break;
      // The Researcher area was folded into the profile; old links still land somewhere.
      case "dashboard":
      case "profile":
        body = AUTH.researcher && route.id !== "edit" ? (
          <ResearcherPage
            id={AUTH.researcher.id}
            own
            onVerify={() => setModal({ kind: "verify" })}
            onScholar={() => setModal({ kind: "scholar" })}
          />
        ) : (
          <ProfileEditor
            onDelete={() =>
              setModal({
                kind: "confirm",
                title: "Delete your researcher profile?",
                text:
                  "Your profile goes, along with the studies you posted and their applications, the endorsements you gave other researchers, and your " +
                  "votes on what gets built next. You'll be signed out, and can register again whenever you like. You can't delete it while you still " +
                  "own research groups. This can't be undone.",
                label: "Delete profile",
                onConfirm: async () => {
                  await backend.deleteProfile();
                  // Same as the participant side: nothing of theirs is left to come back
                  // to, so end the session on the page they'd start from again.
                  backend.signOut("#/auth");
                },
              })
            }
            onVerify={() => setModal({ kind: "verify" })}
            onScholar={() => setModal({ kind: "scholar" })}
            onRor={(seed, onPick) => setModal({ kind: "ror", seed, onPick })}
          />
        );
        break;
      case "terms":
        body = <Terms />;
        break;
      case "privacy":
        body = <Privacy />;
        break;
      case "status":
        body = <Status />;
        break;
      case "about":
        body = <About />;
        break;
      case "help":
        body = <Help />;
        break;
      case "auth":
        body = <Auth route={route} afterAuth={afterAuth} setAfterAuth={setAfterAuth} />;
        break;
      default:
        body = null;
    }
  // After registering, the identity check is the next step. Until it's passed, only the public, sign-in and details pages open.
  const signedInAs = AUTH.researcher || AUTH.participant;
  const idGated =
    !!AUTH.user &&
    !!signedInAs &&
    !signedInAs.idVerified &&
    !["about", "help", "terms", "privacy", "auth", "participant", "profile", "researchers"].includes(route.page);
  if (backend && idGated) body = <IdGate returnTo={location.hash || "#/profile"} />;

  return (
    <UIProvider value={ui}>
      <header>
        <div className="wrap">
          <div className="head">
            <a className="brand" href="#/" aria-label="HumAIn Labs home" onClick={() => setMenuOpen(false)}>
              <Logo animated steam={false} />
            </a>
            <nav
              id="nav"
              className={menuOpen ? "open" : undefined}
              aria-label="Sections"
              onClick={(e) => e.target.closest("a") && setMenuOpen(false)}
            >
              {NAV[role()].map(([k, label]) => (
                <a key={k} href={`#/${k === "home" ? "" : k}`} data-page={k} aria-current={k === navPage ? "page" : "false"}>
                  {label}
                </a>
              ))}
              <div className="menu-extra">
                {AUTH.user ? (
                  <>
                    <span className="menu-account">
                      <Avatar name={AUTH.researcher?.name || AUTH.user.name || "you"} size={30} src={myPhoto} />
                      <span className="small soft">{AUTH.researcher?.name || AUTH.user.name}</span>
                    </span>
                    <button className="btn" onClick={() => backend.signOut()}>
                      <Icon.signout />
                      Sign out
                    </button>
                  </>
                ) : (
                  <>
                    <button className="btn" onClick={() => openAuth("signin")}>
                      Sign in
                    </button>
                    <button className="btn btn-solid" onClick={() => openAuth("register")}>
                      Register
                    </button>
                  </>
                )}
                <button className="btn" onClick={toggle}>
                  {dark ? <Icon.sun /> : <Icon.moon />}
                  {dark ? "Light mode" : "Dark mode"}
                </button>
              </div>
            </nav>
            <div className="who" id="who">
              <Notifications />
              {AUTH.user ? (
                <>
                  {/* The way to your own account: the profile or details page for the
                      side you are on, which is where the password lives too. */}
                  <a
                    className="who-name desk"
                    href={AUTH.researcher ? "#/profile" : AUTH.participant ? "#/participant" : "#/auth"}
                    title={`Signed in as ${AUTH.researcher?.name || AUTH.user.name}${accountTag() ? ` (${accountTag().toLowerCase()} account)` : ""}. Open your account.`}
                  >
                    <Avatar name={AUTH.researcher?.name || AUTH.user.name || "you"} size={38} src={myPhoto} square />
                  </a>
                  <button className="btn icon-btn desk" onClick={() => backend.signOut()} aria-label="Sign out" title="Sign out">
                    <Icon.signout />
                  </button>
                </>
              ) : (
                <>
                  <button className="btn desk" onClick={() => openAuth("signin")}>
                    Sign in
                  </button>
                  <button className="btn btn-solid desk" onClick={() => openAuth("register")}>
                    Register
                  </button>
                </>
              )}
              <button
                className="btn icon-btn theme-btn desk"
                onClick={toggle}
                aria-label={`Switch to ${dark ? "light" : "dark"} mode`}
                title={`Switch to ${dark ? "light" : "dark"} mode`}
              >
                {dark ? <Icon.sun /> : <Icon.moon />}
              </button>
              <button
                className="btn icon-btn menu-btn"
                type="button"
                aria-controls="nav"
                aria-expanded={menuOpen}
                aria-label={menuOpen ? "Close menu" : "Open menu"}
                onClick={() => setMenuOpen((o) => !o)}
              >
                {menuOpen ? <CloseGlyph /> : <MenuGlyph />}
              </button>
            </div>
          </div>
        </div>
      </header>

      <main>
        {showSetupBanner && (
          <div className="setup-banner" role="status">
            <div className="wrap setup-banner-inner">
              <span>Set up your details once, and applying to a study takes one click.</span>
              <div className="setup-banner-actions">
                <a
                  className="btn btn-solid"
                  href="#/participant"
                  onClick={() => sessionStorage.setItem("after-profile", "#/studies")}
                >
                  Set up my details
                </a>
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    try {
                      sessionStorage.setItem("participant-banner", "gone");
                    } catch (e) {}
                    setBannerGone(true);
                  }}
                >
                  Later
                </button>
              </div>
            </div>
          </div>
        )}
        <div id="app">{body}</div>
      </main>

      <footer className="site-footer">
        <div className="wrap footer-inner">
          <div className="footer-brand">
            <strong>HumAIn Labs</strong>
            <span className="soft">Research needs people.</span>
          </div>
          <nav aria-label="Footer">
            <a href="#/about">About</a>
            <a href="#/help">Help and contact</a>
            <a href="#/terms">Terms and conditions</a>
            <a href="#/privacy">Privacy policy</a>
            <a href="#/status">Status</a>
            <a className="footer-social" href={SITE.linkedin} target="_blank" rel="noreferrer" aria-label="HumAIn Labs on LinkedIn" title="LinkedIn">
              <Icon.linkedin />
            </a>
            <a className="footer-social" href={SITE.instagram} target="_blank" rel="noreferrer" aria-label="HumAIn Labs on Instagram" title="Instagram">
              <Icon.instagram />
            </a>
            <a className="footer-social" href={SITE.x} target="_blank" rel="noreferrer" aria-label="HumAIn Labs on X" title="X">
              <Icon.xcom />
            </a>
          </nav>
          <p className="small soft footer-legal">
            © {new Date().getFullYear()} {SITE.legalName} · {SITE.shortAddress} · Company number {SITE.companyNumber}
          </p>
        </div>
      </footer>

      <CookieButton />

      {modal?.kind === "apply" && <ApplyModal study={modal.study} onClose={closeModal} />}
      {modal?.kind === "verify" && <VerifyModal onClose={closeModal} />}
      {modal?.kind === "rate" && <RateModal app={modal.app} study={modal.study} onClose={closeModal} />}
      {modal?.kind === "scholar" && <ScholarModal onClose={closeModal} />}
      {modal?.kind === "ror" && (
        <RorModal
          seed={modal.seed}
          onPick={(hit) => {
            modal.onPick(hit);
            closeModal();
          }}
          onClose={closeModal}
        />
      )}
      {modal?.kind === "confirm" && (
        <ConfirmModal title={modal.title} text={modal.text} label={modal.label} onConfirm={modal.onConfirm} onClose={closeModal} />
      )}

      {toastMsg && (
        <div className="toast" role="status">
          {toastMsg}
        </div>
      )}
    </UIProvider>
  );
}
