import type { ReactNode } from "react";
import { copyFor, deviceStatusText, type Locale } from "../i18n/copy";
import type { NativeBootstrap } from "../native-bridge/types";
import { Wordmark } from "../ui/Brand";
import { Icon } from "../ui/Icon";

/** Product name, the PC this catalog belongs to, and the way to support and account. */
export function AppHeader({
  children,
  device,
  locale,
}: {
  children: ReactNode;
  device?: NativeBootstrap["device"];
  locale: Locale;
}) {
  const copy = copyFor(locale);
  return (
    <header className="app-header">
      <Wordmark height={26} label={copy.appTitle} />
      {device && (
        <p className="device" title={copy.assignedDevice}>
          <Icon name="device" size={20} />
          <span className="visually-hidden">{copy.assignedDevice}: </span>
          <span className="device-name">{device.name}</span>
          {device.status.toUpperCase() !== "COMPLIANT" && (
            <span className="device-alert">
              {deviceStatusText(device.status, copy)}
            </span>
          )}
        </p>
      )}
      <div className="header-actions">{children}</div>
    </header>
  );
}
