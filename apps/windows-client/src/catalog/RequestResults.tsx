import type { Locale } from "../i18n/copy";
import type { AvailableApp } from "../native-bridge/types";
import { Icon } from "../ui/Icon";
import { resultText } from "./actionText";
import type { RequestResult } from "./model";

/**
 * Names how requests ended, because their applications may not be in this list. Always
 * present, so that changes are announced.
 */
export function RequestResults({
  applications,
  locale,
  results,
}: {
  applications: readonly AvailableApp[];
  locale: Locale;
  results: readonly RequestResult[];
}) {
  return (
    <div className="request-results" role="status">
      {results.map((result) => {
        const confirmed =
          "action" in result && result.action.state === "succeeded";
        const listed = applications.some(({ id }) => id === result.appId);
        return (
          <p key={result.appId} className={confirmed ? "confirmed" : undefined}>
            <Icon name={confirmed ? "check" : "warning"} size={18} />
            <span>
              {result.name} · {resultText(result, listed, locale)}
            </span>
          </p>
        );
      })}
    </div>
  );
}
