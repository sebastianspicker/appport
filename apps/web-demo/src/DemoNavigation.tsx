import { Wordmark } from "./Brand";
import { Icon } from "./Icon";
import type { copyForBrowser } from "./copy";
import type { View } from "./data";

type Copy = ReturnType<typeof copyForBrowser>;

export function DemoHeader({ copy }: { copy: Copy }) {
  return (
    <header className="app-header">
      <Wordmark height={26} label="Appport" />
      <p className="device" title={copy.assignedDevice}>
        <Icon name="device" size={20} />
        <span className="visually-hidden">{copy.assignedDevice}: </span>
        <span className="device-name">DEMO-PC-047</span>
      </p>
      <div className="header-actions">
        <a className="header-link" href="#support">
          {copy.supportLink}
        </a>
        <span className="header-user">Demo User</span>
      </div>
    </header>
  );
}

export function DemoNavigation({
  copy,
  counts,
  view,
  onViewChange,
}: {
  copy: Copy;
  counts: Record<View, number>;
  view: View;
  onViewChange: (view: View) => void;
}) {
  return (
    <nav className="catalog-navigation" aria-label={copy.softwareViews}>
      <NavButton
        active={view === "available"}
        count={counts.available}
        label={copy.available}
        onClick={() => onViewChange("available")}
      />
      <NavButton
        active={view === "updates"}
        attention
        count={counts.updates}
        label={copy.updates}
        onClick={() => onViewChange("updates")}
      />
    </nav>
  );
}

function NavButton({
  active,
  attention = false,
  count,
  label,
  onClick,
}: {
  active: boolean;
  attention?: boolean;
  count: number;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      aria-label={`${label} (${count})`}
      aria-current={active ? "page" : undefined}
      className={`nav-item${active ? " active" : ""}`}
      onClick={onClick}
    >
      <span>{label}</span>
      <span
        className={`nav-count${attention && count > 0 ? " attention" : ""}`}
      >
        {count}
      </span>
    </button>
  );
}
