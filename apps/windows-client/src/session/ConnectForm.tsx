import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { problemCopy, type Copy, type Locale } from "../i18n/copy";
import type { ClientProblem, ConnectRequest } from "../native-bridge/types";

/** Resolves to the problem of a rejected sign-in. */
export type ConnectHandler = (
  request: ConnectRequest,
) => Promise<ClientProblem | undefined>;

export function ConnectForm({
  copy,
  locale,
  onConnect,
  replacing = false,
}: {
  copy: Copy;
  locale: Locale;
  onConnect: ConnectHandler;
  replacing?: boolean;
}) {
  const [username, setUsername] = useState("");
  const [secret, setSecret] = useState("");
  const [isPending, setIsPending] = useState(false);
  const [problem, setProblem] = useState<ClientProblem>();
  const pending = useRef(false);
  const usernameInput = useRef<HTMLInputElement>(null);
  const tokenInput = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const errorId = useId();
  const clearCredentials = useCallback(() => {
    setUsername("");
    setSecret("");
    if (usernameInput.current) usernameInput.current.value = "";
    if (tokenInput.current) tokenInput.current.value = "";
  }, []);
  useEffect(() => clearCredentials, [clearCredentials]);
  // Relution answers a wrong name or token like an expired session.
  const error =
    problem === "session-expired"
      ? copy.signInRejected
      : problem && problemCopy(locale, problem);
  // The submitted control was disabled meanwhile, so focus would otherwise be lost.
  useEffect(() => {
    if (problem) usernameInput.current?.focus();
  }, [problem]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    setIsPending(true);
    setProblem(undefined);
    const request = {
      authMethod: "personal_token" as const,
      relutionUsername: username,
      accessToken: secret,
    };
    clearCredentials();
    try {
      setProblem(await onConnect(request));
    } catch {
      setProblem("unknown");
    } finally {
      pending.current = false;
      setIsPending(false);
    }
  }
  return (
    <form
      className="connect-form"
      onSubmit={(event) => void submit(event)}
      aria-busy={isPending}
    >
      <label>
        {copy.relutionUsername}
        <input
          ref={usernameInput}
          name="relution-username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus={!replacing}
          aria-describedby={error ? errorId : undefined}
          disabled={isPending}
          required
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
      </label>
      <label>
        {copy.accessToken}
        <input
          ref={tokenInput}
          name="relution-access-token"
          type="password"
          autoComplete="off"
          aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          disabled={isPending}
          required
          value={secret}
          onChange={(event) => setSecret(event.target.value)}
        />
      </label>
      <small id={hintId}>{copy.tokenHint}</small>
      {error && (
        <div className="connect-error inline-error" role="alert" id={errorId}>
          <span>
            <strong>{error[0]}</strong>
            <br />
            {error[1]}
          </span>
        </div>
      )}
      <button className="primary" disabled={isPending} type="submit">
        {isPending
          ? copy.signingIn
          : replacing
            ? copy.replaceToken
            : copy.signIn}
      </button>
      {isPending && (
        <span role="status" className="connect-status">
          {copy.signingIn}
        </span>
      )}
    </form>
  );
}
