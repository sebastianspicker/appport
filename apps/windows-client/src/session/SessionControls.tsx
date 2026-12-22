import { useState } from "react";
import { copyFor, type Locale } from "../i18n/copy";
import type { NativeBootstrap } from "../native-bridge/types";
import { AccountDialog } from "./AccountDialog";
import { ConnectForm, type ConnectHandler } from "./ConnectForm";
import { PortalButton } from "./PortalButton";
import { useSignOutRequest } from "./useSignOutRequest";

export function SessionControls({
  bootstrap,
  credentialLeft,
  signedIn,
  locale,
  warning,
  onConnect,
  onOpenPortal,
  onSignOut,
}: {
  bootstrap: NativeBootstrap | undefined;
  /** The last sign-out could not delete the stored credential. */
  credentialLeft: boolean;
  locale: Locale;
  signedIn: boolean;
  warning?: string;
  onConnect: ConnectHandler;
  onOpenPortal: () => Promise<void>;
  onSignOut: () => Promise<void>;
}) {
  const copy = copyFor(locale);
  const [accountOpen, setAccountOpen] = useState(false);
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  if (!bootstrap && signedIn)
    return (
      <SignOutButton
        label={copy.signOut}
        busyLabel={copy.signingOut}
        onSignOut={onSignOut}
      />
    );
  if (!bootstrap)
    return (
      <section className="connect-wrap" aria-labelledby="connect-title">
        <div className="connect-intro">
          <div className="connect-brand">
            <span className="brand-mark" aria-hidden="true">
              A
            </span>
            <strong>{copy.appTitle}</strong>
          </div>
          <p className="connect-pitch">{copy.signInPitch}</p>
          <ol className="connect-steps">
            {copy.signInSteps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
        <div className="connect-panel">
          <h1 id="connect-title">{copy.signInTitle}</h1>
          <p>{copy.signInSummary}</p>
          <ConnectForm copy={copy} locale={locale} onConnect={onConnect} />
          <PortalButton copy={copy} onOpen={onOpenPortal} />
          <small className="token-guidance">{copy.tokenGuidance}</small>
          {credentialLeft && (
            <SignOutButton
              label={copy.signOut}
              busyLabel={copy.signingOut}
              onSignOut={onSignOut}
            />
          )}
        </div>
      </section>
    );
  return (
    <div className="session-controls">
      <button
        className="secondary account-button"
        onClick={(event) => {
          setOpener(event.currentTarget);
          setAccountOpen(true);
        }}
        aria-haspopup="dialog"
      >
        {copy.account}
      </button>
      {accountOpen && (
        <AccountDialog
          bootstrap={bootstrap}
          locale={locale}
          warning={warning}
          opener={opener}
          onClose={() => setAccountOpen(false)}
          onConnect={onConnect}
          onOpenPortal={onOpenPortal}
          onSignOut={onSignOut}
        />
      )}
    </div>
  );
}

/** Without a catalog there is no account dialog, but the stored session must stay removable. */
function SignOutButton({
  label,
  busyLabel,
  onSignOut,
}: {
  label: string;
  busyLabel: string;
  onSignOut: () => Promise<void>;
}) {
  const { signOut, signingOut } = useSignOutRequest(onSignOut);
  return (
    <div className="session-controls">
      <button
        className="secondary account-button"
        disabled={signingOut}
        onClick={signOut}
      >
        {signingOut ? busyLabel : label}
      </button>
    </div>
  );
}
