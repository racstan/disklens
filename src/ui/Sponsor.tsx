// "Sponsor" button with a small menu of two links, and the same two links as plain text in the sidebar footer.
// The same as in aiusagedashboard and the other dashboards.
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon.tsx";

export const SPONSOR_LINKS = [
  { label: "GitHub Sponsors", href: "https://github.com/sponsors/racstan" },
  { label: "Buy Me a Coffee", href: "https://buymeacoffee.com/rachitasthana" },
] as const;

export function SponsorMenu() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div className="dropdown" ref={box}>
      <button type="button" className="btn sponsor-btn" aria-haspopup="true" aria-expanded={open} aria-label="Sponsor" onClick={() => setOpen((o) => !o)}>
        <Icon name="heart" size={15} />
        <span className="hide-phone">Sponsor</span>
      </button>
      {open && (
        <div className="dropdown-menu sponsor-menu" role="group" aria-label="Sponsor">
          {SPONSOR_LINKS.map((l) => (
            <a key={l.href} className="menu-link" href={l.href} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>
              <Icon name="heart" size={14} />
              {l.label}
              <span className="spacer" />
              <Icon name="external" size={12} />
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
