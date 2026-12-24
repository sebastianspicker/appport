import { deviceStatusText, type Copy, type Locale } from "../i18n/copy";
import type { SupportDetails } from "../native-bridge/types";

type DetailRow = { label: string; value: string; readOut?: boolean };

/** Shows what IT asks for first; the rest is one click away. */
export function SupportDetailsList({
  copy,
  details,
}: {
  copy: Copy;
  details: SupportDetails;
}) {
  const rows = supportDetailRows(copy, details);
  const asked: string[] = [
    copy.supportDeviceName,
    copy.supportSerial,
    copy.supportUsername,
    copy.supportAppVersion,
    copy.supportWindows,
  ];
  return (
    <>
      <dl className="facts support-details">
        {asked.flatMap((label) =>
          rows
            .filter((row) => row.label === label)
            .map((row) => <Detail key={label} {...row} />),
        )}
      </dl>
      <details className="support-more">
        <summary>{copy.supportMore}</summary>
        <dl className="facts support-details">
          {rows
            .filter((row) => !asked.includes(row.label))
            .map((row) => (
              <Detail key={row.label} {...row} />
            ))}
        </dl>
      </details>
    </>
  );
}

/** `readOut` marks names and numbers that people read to IT character by character. */
function supportDetailRows(copy: Copy, details: SupportDetails): DetailRow[] {
  const unavailable = copy.notAvailable;
  const notReported = copy.notReportedByRelution;
  return [
    {
      label: copy.supportDeviceName,
      value: details.deviceName ?? unavailable,
      readOut: details.deviceName !== null,
    },
    { label: copy.supportUsername, value: details.username, readOut: true },
    {
      label: copy.supportWindows,
      value: windowsDisplay(details.windowsDisplay, unavailable),
    },
    {
      label: copy.supportManufacturer,
      value: details.manufacturer ?? unavailable,
    },
    { label: copy.supportModel, value: details.model ?? unavailable },
    {
      label: copy.supportSerial,
      value: details.smbiosSerial ?? unavailable,
      readOut: details.smbiosSerial !== null,
    },
    {
      label: copy.supportRelutionConnection,
      value: details.matchedRelutionLastConnectionAt ?? notReported,
    },
    {
      label: copy.supportRelutionIp,
      value: details.matchedRelutionLastIp ?? notReported,
    },
    {
      label: copy.supportDeviceStatus,
      value: details.deviceStatus
        ? deviceStatusText(details.deviceStatus, copy)
        : unavailable,
    },
    { label: copy.supportAppVersion, value: details.appVersion },
    {
      label: copy.supportSourceRevision,
      value: details.sourceRevision,
      readOut: true,
    },
    ...supportCounts(copy, details),
  ];
}

function supportCounts(copy: Copy, details: SupportDetails): DetailRow[] {
  const count = (value: number | null) => String(value ?? copy.notAvailable);
  return [
    {
      label: copy.supportAssignedCount,
      value: count(details.assignedEligibleCount),
    },
    { label: copy.supportAvailableCount, value: count(details.availableCount) },
    { label: copy.supportUpdateCount, value: count(details.updateCount) },
  ];
}

function windowsDisplay(value: string, unavailable: string) {
  return value === "unsupported" || value === "unknown" ? unavailable : value;
}

export function SupportConfirmationDetails({
  copy,
  details,
}: {
  copy: Copy;
  details: SupportDetails;
}) {
  return (
    <dl className="facts">
      <Detail label={copy.supportUsername} value={details.username} readOut />
      <Detail
        label={copy.supportDeviceName}
        value={details.deviceName ?? copy.notAvailable}
        readOut={details.deviceName !== null}
      />
      <Detail
        label={copy.supportSerial}
        value={details.smbiosSerial ?? copy.notAvailable}
        readOut={details.smbiosSerial !== null}
      />
      <Detail
        label={copy.supportRelutionIp}
        value={details.matchedRelutionLastIp ?? copy.notReportedByRelution}
      />
    </dl>
  );
}

export function formatSupportDetails(copy: Copy, details: SupportDetails) {
  return [
    `Appport ${copy.support}:`,
    ...supportDetailRows(copy, details).map(
      ({ label, value }) => `${label}: ${value}`,
    ),
  ].join("\n");
}

export function formatSupportBytes(locale: Locale, bytes: number) {
  return new Intl.NumberFormat(locale === "de" ? "de-DE" : "en-US", {
    style: "unit",
    unit: "kilobyte",
    maximumFractionDigits: 1,
  }).format(bytes / 1024);
}

function Detail({ label, value, readOut }: DetailRow) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{readOut ? <code>{value}</code> : value}</dd>
    </div>
  );
}
