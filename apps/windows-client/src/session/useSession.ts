import { useMemo, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { copyFor, type Copy, type Locale } from "../i18n/copy";
import type {
  ClientProblem,
  ConnectRequest,
  SignOutOutcome,
} from "../native-bridge/types";
import { native } from "../native-bridge/native";
import { problemFor } from "../native-bridge/problem";

/** The catalog capabilities that session changes need; the app composition supplies them. */
type CatalogControl = {
  /** Invalidates in-flight catalog work and local action state of the current session. */
  cancel: () => void;
  currentGeneration: () => number;
  load: () => Promise<void>;
  /** Drops everything that belongs to the previous session, then shows `phase`. */
  restart: (phase: ClientProblem) => void;
};

type SessionContext = {
  catalog: CatalogControl;
  copy: Copy;
  setCredentialLeft: Dispatch<SetStateAction<boolean>>;
  setWarning: Dispatch<SetStateAction<string | undefined>>;
};

/** Resolves to the problem of a rejected sign-in. A running session stays as it is then. */
function createConnect({
  catalog,
  copy,
  setCredentialLeft,
  setWarning,
}: SessionContext) {
  return async (
    request: ConnectRequest,
  ): Promise<ClientProblem | undefined> => {
    const generation = catalog.currentGeneration();
    const isCurrent = () => catalog.currentGeneration() === generation;
    let started;
    try {
      started = await native.connect(request);
    } catch (error) {
      return isCurrent() ? problemFor(error) : undefined;
    }
    if (!isCurrent()) return undefined;
    setCredentialLeft(false);
    setWarning(
      started.backgroundCheckRegistered
        ? undefined
        : copy.backgroundCheckUnavailable,
    );
    catalog.restart("loading");
    await catalog.load();
    return undefined;
  };
}

function signedOutWarning(outcome: SignOutOutcome, copy: Copy) {
  if (!outcome.scheduledTaskRemoved || !outcome.notificationStateCleared)
    return copy.signOutPartial;
  return outcome.tokenRevocationRequired ? copy.signedOut : undefined;
}

function createSignOut({
  catalog,
  copy,
  setCredentialLeft,
  setWarning,
}: SessionContext) {
  const signOut = async () => {
    setWarning(undefined);
    catalog.cancel();
    const outcome = await native.signOut().catch(() => undefined);
    setCredentialLeft(outcome?.credentialRemoved === false);
    if (!outcome?.credentialRemoved) {
      setWarning(outcome ? copy.signOutIncomplete : copy.signOutFailed);
      void catalog.load();
      return;
    }
    catalog.restart("session-expired");
    setWarning(signedOutWarning(outcome, copy));
  };
  let running: Promise<void> | undefined;
  // A second request joins the first: only one answer says whether to revoke the token.
  return () => {
    running ??= signOut().finally(() => {
      running = undefined;
    });
    return running;
  };
}

/** Signing in and out share one warning, so that neither can leave the other's behind. */
export function useSession(locale: Locale, catalog: CatalogControl) {
  const [warning, setWarning] = useState<string>();
  // The stored credential outlived the last sign-out, so signing out must stay possible.
  const [credentialLeft, setCredentialLeft] = useState(false);
  const commands = useMemo(() => {
    const context = {
      catalog,
      copy: copyFor(locale),
      setCredentialLeft,
      setWarning,
    };
    return {
      connect: createConnect(context),
      signOut: createSignOut(context),
    };
  }, [catalog, locale]);
  return { ...commands, credentialLeft, warning };
}
