import { useState } from "react";
import { copyFor, deviceStatusText, type Locale } from "../i18n/copy";
import type { NativeBootstrap } from "../native-bridge/types";
import { useModalDialog } from "../ui/useModalDialog";
import { ConnectForm, type ConnectHandler } from "./ConnectForm";
import { PortalButton } from "./PortalButton";
import { useSignOutRequest } from "./useSignOutRequest";

export function AccountDialog({
  bootstrap,
  locale,
  warning,
  opener,
  onClose,
  onConnect,
  onOpenPortal,
  onSignOut,
}: {
  bootstrap: NativeBootstrap;
  locale: Locale;
  warning?: string;
  opener: HTMLElement | null;
  onClose: () => void;
  onConnect: ConnectHandler;
  onOpenPortal: () => Promise<void>;
  onSignOut: () => Promise<void>;
}) {
  const copy = copyFor(locale);
  const dialogRef = useModalDialog(opener, onClose);
  const { failed, signOut, signingOut } = useSignOutRequest(onSignOut);
  const [connecting, setConnecting] = useState(false);
  // A closed dialog could not show why a new token was rejected.
  const connect: ConnectHandler = async (request) => {
    setConnecting(true);
    try {
      return await onConnect(request);
    } finally {
      setConnecting(false);
    }
  };
  const busy = signingOut || connecting;
  return (
    <dialog
      ref={dialogRef}
      className="account-dialog"
      aria-labelledby="account-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header className="account-header">
        <h2 id="account-title">{copy.account}</h2>
        <button
          className="secondary"
          autoFocus
          disabled={busy}
          onClick={onClose}
        >
          {copy.close}
        </button>
      </header>
      <div className="account-identity">
        <strong>{bootstrap.user.displayName}</strong>
        <p>
          {copy.forThisDevice}: <code>{bootstrap.device.name}</code>
        </p>
        <p>
          {copy.supportDeviceStatus}:{" "}
          {deviceStatusText(bootstrap.device.status, copy)}
        </p>
      </div>
      <fieldset className="account-settings" disabled={signingOut}>
        <details className="replace-token">
          <summary>{copy.replaceToken}</summary>
          <ConnectForm
            copy={copy}
            locale={locale}
            onConnect={connect}
            replacing
          />
        </details>
        <PortalButton copy={copy} onOpen={onOpenPortal} />
        <p className="token-guidance">{copy.tokenGuidance}</p>
      </fieldset>
      <div className="account-actions">
        <button className="secondary" disabled={signingOut} onClick={signOut}>
          {signingOut ? copy.signingOut : copy.signOut}
        </button>
      </div>
      {signingOut && (
        <p className="connect-status" role="status">
          {copy.signOutWaiting}
        </p>
      )}
      {(failed || warning) && (
        <p className="inline-error" role="alert">
          {failed ? copy.signOutFailed : warning}
        </p>
      )}
    </dialog>
  );
}
