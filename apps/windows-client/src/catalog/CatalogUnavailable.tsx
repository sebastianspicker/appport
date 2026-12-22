import { useRef, useState, type ReactNode } from "react";
import { copyFor, type Locale } from "../i18n/copy";
import { Icon } from "../ui/Icon";
import { Status } from "../ui/Status";
import type { Catalog } from "./model";

/**
 * Shown while the first catalog of a session loads or could not be loaded. The session exists,
 * so this offers a retry, support and sign-out instead of asking for a token again.
 */
export function CatalogUnavailable({
  catalog,
  locale,
  sessionControls,
  supportPanel,
  warning,
}: {
  catalog: Catalog;
  locale: Locale;
  sessionControls: ReactNode;
  supportPanel: (active: boolean) => ReactNode;
  warning: ReactNode;
}) {
  const copy = copyFor(locale);
  const [supportOpen, setSupportOpen] = useState(false);
  const main = useRef<HTMLElement>(null);
  const recover = () => {
    // The clicked button disappears while the catalog loads.
    main.current?.focus();
    catalog.recover();
  };
  const problem = catalog.phase === "ready" ? "loading" : catalog.phase;
  // `Status` offers no retry for these, because IT has to act first. The page needs one after that.
  const needsRefresh =
    problem === "authorization-denied" || problem === "device-match-failed";
  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand-lockup">
          <span className="brand-mark" aria-hidden="true">
            A
          </span>
          <strong>{copy.appTitle}</strong>
        </div>
        {catalog.signedIn && (
          <div className="header-actions">
            <button
              className="support-link text-button"
              aria-expanded={supportOpen}
              onClick={() => setSupportOpen(!supportOpen)}
            >
              {copy.support}
            </button>
            {sessionControls}
          </div>
        )}
      </header>
      <main className="content-pane" ref={main} tabIndex={-1}>
        <header className="content-header">
          <h1>{copy.software}</h1>
          <p>{copy.summary}</p>
        </header>
        {warning}
        <Status problem={problem} locale={locale} retry={recover} />
        {needsRefresh && (
          <button className="refresh-button text-button" onClick={recover}>
            <Icon name="updates" size={20} />
            {copy.refresh}
          </button>
        )}
        {supportOpen && supportPanel(true)}
      </main>
    </div>
  );
}
