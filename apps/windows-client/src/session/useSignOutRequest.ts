import { useRef, useState } from "react";

/** Runs one sign-out at a time. It waits for submitted work, so it can take a while. */
export function useSignOutRequest(onSignOut: () => Promise<void>) {
  const pending = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const [failed, setFailed] = useState(false);
  async function signOut() {
    if (pending.current) return;
    pending.current = true;
    setSigningOut(true);
    setFailed(false);
    try {
      await onSignOut();
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      setSigningOut(false);
    }
  }
  return { failed, signOut: () => void signOut(), signingOut };
}
