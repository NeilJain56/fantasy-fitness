import type { ReactNode } from "react";

/** Collapsible top-level module (native `<details>`), collapsed unless `defaultOpen`. */
export function ModuleDisclosure({
  title,
  icon,
  sub,
  defaultOpen = false,
  ariaLabel,
  children,
}: {
  title: string;
  icon: ReactNode;
  sub?: ReactNode;
  defaultOpen?: boolean;
  ariaLabel: string;
  children: ReactNode;
}) {
  return (
    <details className="module module-disclosure" open={defaultOpen} aria-label={ariaLabel}>
      <summary className="module-bar">
        <span className="module-bar-title">
          {icon}
          {title}
        </span>
        {sub ? <span className="module-bar-sub">{sub}</span> : null}
      </summary>
      {children}
    </details>
  );
}

/** Flat collapsible row group used inside a module (never nested card-in-card). */
export function DisclosureGroup({
  title,
  icon,
  meta,
  tone,
  inset = false,
  defaultOpen = false,
  children,
}: {
  title: string;
  icon?: ReactNode;
  meta?: ReactNode;
  tone?: "danger" | undefined;
  inset?: boolean;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const className = [
    "disclosure-group",
    tone === "danger" ? "is-danger" : "",
    inset ? "is-inset" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <details className={className} open={defaultOpen}>
      <summary className="disclosure-summary">
        <span className="disclosure-title">
          {icon}
          {title}
        </span>
        {meta ? <span className="disclosure-meta">{meta}</span> : null}
      </summary>
      <div className="disclosure-body">{children}</div>
    </details>
  );
}
