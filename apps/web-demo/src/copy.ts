type Locale = "de" | "en";

type Copy = {
  locale: Locale;
  managedSoftware: string;
  assignedDevice: string;
  supportLink: string;
  trackRequested: string;
  trackSent: string;
  trackVerifying: string;
  trackConfirmed: string;
  softwareViews: string;
  toolbarLabel: string;
  available: string;
  updates: string;
  availableSummary: string;
  updatesSummary: string;
  searchPlaceholder: string;
  source: string;
  allSources: string;
  install: string;
  update: string;
  retry: string;
  locked: string;
  queued: string;
  verifying: string;
  verifyingUpdate: string;
  succeeded: string;
  failed: string;
  reviewInstall: string;
  reviewUpdate: string;
  requestInstall: string;
  requestUpdate: string;
  statusInstall: string;
  statusUpdate: string;
  back: string;
  forDevice: string;
  confirmText: string;
  installed: string;
  updated: string;
  receipt: string;
  close: string;
  cancel: string;
  installedNow: string;
  installedVersion: string;
  targetVersion: string;
  noResults: string;
  empty: string;
  support: string;
  supportText: string;
  supportIp: string;
  supportUser: string;
  supportDevice: string;
  supportSerial: string;
  supportWindows: string;
  supportNetwork: string;
  demoNotice: string;
  disclosure: string;
};

const copies: Record<Locale, Copy> = {
  en: {
    locale: "en",
    managedSoftware: "Approved software",
    assignedDevice: "Assigned device",
    supportLink: "Support",
    trackRequested: "Requested",
    trackSent: "Sent",
    trackVerifying: "Verifying",
    trackConfirmed: "Confirmed",
    softwareViews: "Software views",
    toolbarLabel: "Search and source",
    available: "Available",
    updates: "Updates",
    availableSummary:
      "Chosen for this fictional PC by a fictional organization.",
    updatesSummary: "Newer approved versions of software already on this PC.",
    searchPlaceholder: "Search software",
    source: "Source",
    allSources: "All sources",
    install: "Install",
    update: "Update",
    retry: "Retry",
    locked: "Locked for review",
    queued: "Queued",
    verifying: "Verifying installation",
    verifyingUpdate: "Verifying update",
    succeeded: "Succeeded",
    failed: "Failed",
    reviewInstall: "Review installation",
    reviewUpdate: "Review update",
    requestInstall: "Request installation",
    requestUpdate: "Request update",
    statusInstall: "Installation status",
    statusUpdate: "Update status",
    back: "Back to overview",
    forDevice: "For this device",
    confirmText:
      "Nothing is installed. The demo plays Requested, Verifying, Confirmed and resets on reload.",
    installed: "Installation confirmed",
    updated: "Update confirmed",
    receipt: "The simulated inventory of DEMO-PC-047 shows the new version.",
    close: "Close",
    cancel: "Cancel",
    installedNow: "Installed: {version}",
    installedVersion: "Installed version",
    targetVersion: "Target version",
    noResults: "No software matches the selected filters.",
    empty: "Nothing here right now.",
    support: "Demo support details",
    supportText: "The fictional details IT would ask you for.",
    supportIp: "Documentation/test-only endpoint: 192.0.2.47",
    supportUser: "User",
    supportDevice: "Device",
    supportSerial: "Serial",
    supportWindows: "Windows",
    supportNetwork: "Network",
    demoNotice: "Interactive demo with synthetic catalog data only.",
    disclosure:
      "Synthetic data. No backend or credentials are used. Changes reset when this page reloads.",
  },
  de: {
    locale: "de",
    managedSoftware: "Freigegebene Software",
    assignedDevice: "Zugeordnetes Gerät",
    supportLink: "Support",
    trackRequested: "Angefordert",
    trackSent: "Gesendet",
    trackVerifying: "Prüfung",
    trackConfirmed: "Bestätigt",
    softwareViews: "Softwareansichten",
    toolbarLabel: "Suche und Quelle",
    available: "Verfügbar",
    updates: "Updates",
    availableSummary:
      "Für diesen fiktiven PC von einer fiktiven Organisation ausgewählt.",
    updatesSummary:
      "Neuere freigegebene Versionen bereits installierter Software.",
    searchPlaceholder: "Software suchen",
    source: "Quelle",
    allSources: "Alle Quellen",
    install: "Installieren",
    update: "Aktualisieren",
    retry: "Erneut versuchen",
    locked: "Für Prüfung gesperrt",
    queued: "Eingereiht",
    verifying: "Installation wird überprüft",
    verifyingUpdate: "Update wird überprüft",
    succeeded: "Erfolgreich",
    failed: "Fehlgeschlagen",
    reviewInstall: "Installation vorbereiten",
    reviewUpdate: "Update vorbereiten",
    requestInstall: "Installation anfordern",
    requestUpdate: "Update anfordern",
    statusInstall: "Installationsstatus",
    statusUpdate: "Updatestatus",
    back: "Zurück zur Übersicht",
    forDevice: "Für dieses Gerät",
    confirmText:
      "Es wird nichts installiert. Die Demo zeigt Angefordert, Prüfung, Bestätigt und setzt sich beim Neuladen zurück.",
    installed: "Installation bestätigt",
    updated: "Update bestätigt",
    receipt:
      "Der simulierte Softwarebestand von DEMO-PC-047 zeigt die neue Version.",
    close: "Schließen",
    cancel: "Abbrechen",
    installedNow: "Installiert: {version}",
    installedVersion: "Installierte Version",
    targetVersion: "Zielversion",
    noResults: "Keine Software entspricht den ausgewählten Filtern.",
    empty: "Zurzeit nichts vorhanden.",
    support: "Demo-Supportdetails",
    supportText: "Die fiktiven Angaben, nach denen die IT fragen würde.",
    supportIp: "Dokumentations-/Test-Endpunkt: 192.0.2.47",
    supportUser: "Benutzer",
    supportDevice: "Gerät",
    supportSerial: "Seriennummer",
    supportWindows: "Windows",
    supportNetwork: "Netzwerk",
    demoNotice:
      "Interaktive Demo mit ausschließlich synthetischen Katalogdaten.",
    disclosure:
      "Synthetische Daten. Es gibt kein Backend und keine Zugangsdaten. Änderungen werden beim Neuladen zurückgesetzt.",
  },
};

export function copyForBrowser(): Copy {
  return copies[
    navigator.language.toLowerCase().startsWith("de") ? "de" : "en"
  ];
}
