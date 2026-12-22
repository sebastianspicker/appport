import { useEffect } from "react";
import { CatalogPage } from "../catalog/CatalogPage";
import { useCatalog } from "../catalog/useCatalog";
import { localeFor } from "../i18n/copy";
import { native } from "../native-bridge/native";
import { SessionControls } from "../session/SessionControls";
import { useSession } from "../session/useSession";
import { SupportPanel } from "../support/SupportPanel";

export function App() {
  const locale = localeFor(navigator.language);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const { catalog, control } = useCatalog(locale);
  const { connect, credentialLeft, signOut, warning } = useSession(
    locale,
    control,
  );
  const { bootstrap } = catalog;
  return (
    <CatalogPage
      catalog={catalog}
      locale={locale}
      sessionWarning={warning}
      sessionControls={
        <SessionControls
          key={bootstrap ? "connected" : "signed-out"}
          signedIn={catalog.signedIn === true}
          warning={warning}
          bootstrap={bootstrap}
          credentialLeft={credentialLeft}
          locale={locale}
          onConnect={connect}
          onOpenPortal={native.openRelutionPortal}
          onSignOut={signOut}
        />
      }
      supportPanel={(active) => (
        <SupportPanel
          key={catalog.iconSession}
          identity={
            bootstrap
              ? `${bootstrap.user.displayName}\u0000${bootstrap.device.name}`
              : ""
          }
          locale={locale}
          active={active}
        />
      )}
    />
  );
}
