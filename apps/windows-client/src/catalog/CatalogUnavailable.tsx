import { useRef, useState, type ReactNode } from "react";
import { copyFor, type Locale } from "../i18n/copy";
import { Icon } from "../ui/Icon";
import { Status } from "../ui/Status";
import { AppHeader } from "./AppHeader";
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
    main.current?.focus({ preventScroll: true });
    catalog.recover();
  };
  const problem = catalog.phase === "ready" ? "loading" : catalog.phase;
  // `Status` offers no retry for these, because IT has to act first. The page needs one after that.
  const needsRefresh =
    problem === "authorization-denied" || problem === "device-match-failed";
  return (
    <div className="app-shell">
      <AppHeader locale={locale}>
        {catalog.signedIn && (
          <>
            <button
              className="text-button"
              aria-expanded={supportOpen}
              onClick={() => setSupportOpen(!supportOpen)}
            >
              {copy.support}
            </button>
            {sessionControls}
          </>
        )}
      </AppHeader>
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
