/**
 * What the page shows when the page itself breaks.
 *
 * Without this, one thrown error during render unmounts the whole tree and the person is
 * left looking at a white screen with nothing to click and nothing to read — the worst
 * possible failure, because it looks like the site is gone rather than that one thing
 * went wrong. React only offers this through a class component, so this is the one place
 * in the app that uses one.
 *
 * The message says what to do next rather than what went wrong internally: the details
 * go to the console for whoever is reading logs, not to the person, who can do nothing
 * with a stack trace. Reloading is offered because most render errors come from one bad
 * record in a list, and a reload after the data moves on usually clears it.
 */
import { Component } from "react";

export class Boundary extends Component {
  constructor(props) {
    super(props);
    this.state = { broken: false };
  }

  static getDerivedStateFromError() {
    return { broken: true };
  }

  componentDidCatch(error, info) {
    // Kept out of the person's way, but not swallowed: without this the error is lost.
    console.error("HumAIn Labs: a page failed to render.", error, info && info.componentStack);
  }

  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="boundary" role="alert">
        <h1>This page didn't load</h1>
        <p>
          Something went wrong at our end, not yours. Nothing you've saved is affected — reloading usually
          clears it.
        </p>
        <div className="boundary-actions">
          <button className="btn btn-solid" onClick={() => window.location.reload()}>
            Reload the page
          </button>
          <a className="btn" href="#/">
            Go to the home page
          </a>
        </div>
        <p className="small soft">
          If it keeps happening, tell us on the <a href="#/help">help page</a> and we'll look into it.
        </p>
      </div>
    );
  }
}
