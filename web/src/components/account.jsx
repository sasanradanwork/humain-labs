/**
 * Changing a password you still know, as opposed to resetting one you've forgotten.
 *
 * Only accounts that sign in with a password have one to change: an account that comes in
 * through Microsoft or GitHub has its password wherever that provider keeps it, so this
 * shows nothing at all for those.
 */
import { useState } from "react";
import { AUTH } from "../lib/store.js";
import { Field, Form, SubmitButton, useUI } from "../lib/ui.jsx";
import { MIN_PASSWORD } from "../lib/password.js";

export function ChangePassword() {
  const { backend, toast } = useUI();
  const [open, setOpen] = useState(false);
  // The preview keeps accounts in this browser, so a session started before accounts
  // existed has no password on file; the backend says so plainly if they try.
  if (!AUTH.user || (backend.kind === "azure" && AUTH.user.provider !== "password")) return null;

  return (
    <div className="fsec" style={{ marginTop: 26 }}>
      <h2>Change your password</h2>
      <p className="hint">
        You'll need the one you use now. Changing it signs you out anywhere else you're still signed in. If you've forgotten it, sign
        out and use <strong>Forgotten your password?</strong> on the sign-in page instead.
      </p>
      {!open ? (
        <button type="button" className="btn" onClick={() => setOpen(true)}>
          Change password
        </button>
      ) : (
        <Form
          className="stack"
          onSubmit={async (d) => {
            await backend.changePassword({ current: d.current, password: d.password });
            setOpen(false);
            toast("Password changed. Anywhere else you were signed in has been signed out.");
          }}
        >
          <Field label="Your current password">
            <input name="current" type="password" required maxLength="200" autoComplete="current-password" autoFocus />
          </Field>
          <Field
            label="New password"
            hint={<div className="counter" style={{ textAlign: "left" }}>At least {MIN_PASSWORD} characters.</div>}
          >
            <input name="password" type="password" required minLength={MIN_PASSWORD} maxLength="200" autoComplete="new-password" />
          </Field>
          <div className="row">
            <SubmitButton className="btn btn-solid">Save new password</SubmitButton>
            <button type="button" className="btn" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </Form>
      )}
    </div>
  );
}

/**
 * Closing the account itself.
 *
 * Deleting a profile already takes the login with it, so this is for the sign-in left
 * with nothing on it: somebody who never finished setting a profile up, or who deleted
 * one before deletions took the account too. Without it they cannot register again with
 * their own address and cannot clear it themselves either.
 *
 * It sits below Change password rather than beside the profile deletion, because it is
 * about the account and not about anything they have published. Only password accounts
 * see it; a Microsoft or GitHub identity is the provider's to close, not ours.
 */
export function CloseAccount() {
  const { backend, toast, confirm } = useUI();
  if (!AUTH.user || (backend.kind === "azure" && AUTH.user.provider !== "password")) return null;
  const hasProfile = !!AUTH.researcher || !!AUTH.participant;

  return (
    <div className="fsec" style={{ marginTop: 26 }}>
      <h2>Close your account</h2>
      <p className="hint">
        {hasProfile
          ? "This removes your sign-in along with everything your profile holds, and frees your email address to register with again. Deleting your profile does the same thing."
          : "There's nothing on this account yet. Closing it frees your email address, so you can register with it again from scratch."}
      </p>
      <button
        type="button"
        className="btn btn-danger"
        onClick={() =>
          confirm({
            title: "Close your account?",
            text:
              "Your sign-in goes, along with anything still held under it. Your email address is freed, so you can register with it " +
              "again whenever you like — you'd start from scratch. This can't be undone.",
            label: "Close account",
            onConfirm: async () => {
              await backend.deleteAccount();
              toast("Account closed. That email address is free to register with again.");
              backend.signOut("#/auth");
            },
          })
        }
      >
        Close account
      </button>
    </div>
  );
}
