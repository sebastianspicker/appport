import type { copyForBrowser } from "./copy";

export function DemoSupport({
  copy,
}: {
  copy: ReturnType<typeof copyForBrowser>;
}) {
  return (
    <section className="support-panel" id="support">
      <details>
        <summary>
          <span>
            <strong>{copy.support}</strong>
            <span>{copy.supportText}</span>
          </span>
        </summary>
        <dl className="facts support-details">
          <Detail label={copy.supportUser} value="Demo User" />
          <Detail label={copy.supportDevice} value="DEMO-PC-047" readOut />
          <Detail label={copy.supportSerial} value="DEMO-SERIAL-047" readOut />
          <Detail
            label={copy.supportWindows}
            value="Windows 11 Enterprise (demo)"
          />
          <Detail label={copy.supportNetwork} value={copy.supportIp} />
        </dl>
      </details>
    </section>
  );
}

function Detail({
  label,
  readOut,
  value,
}: {
  label: string;
  /** Set for names and numbers that people read to IT character by character. */
  readOut?: boolean;
  value: string;
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{readOut ? <code>{value}</code> : value}</dd>
    </div>
  );
}
