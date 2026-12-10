// Small shared pieces: Culprit badge, Stale pill, row actions, notices, toasts.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { api } from "./api.ts";
import { badgeHue } from "./format.ts";
import { Icon, type IconName } from "./Icon.tsx";

export function CulpritBadge({ kind, name }: { kind: string; name: string }) {
  return <span className={`badge hue-${badgeHue(kind)}`} title={`Culprit: ${name}`}>{name}</span>;
}

export function StalePill({ title }: { title?: string }) {
  return (
    <span className="pill stale" title={title ?? "Its project hasn't changed for longer than the stale age: most likely safe to remove."}>
      <Icon name="clock" size={11} />
      Stale
    </span>
  );
}

// ---- toasts ----

type Toast = { id: number; text: string; bad?: boolean };
const ToastContext = createContext<(text: string, bad?: boolean) => void>(() => undefined);
export const useToast = () => useContext(ToastContext);

export function ToastHost({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const show = useCallback((text: string, bad?: boolean) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, ...(bad ? { bad } : {}) }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.bad ? "bad" : ""}`}>
            <Icon name={t.bad ? "warning" : "check"} size={14} />
            {t.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
}

export function IconButton({ icon, label, onClick, small }: { icon: IconName; label: string; onClick: () => void; small?: boolean }) {
  return (
    <button type="button" className={`icon-btn ${small ? "small" : ""}`} title={label} aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}>
      <Icon name={icon} size={small ? 13 : 15} />
    </button>
  );
}

/** Copy path, Copy command (when there is one) and Open in Explorer / Finder / Files. */
export function RowActions({ path, command, platform, small }: { path: string; command?: string; platform: string; small?: boolean }) {
  const toast = useToast();
  const openLabel = platform === "win32" ? "Open in Explorer" : platform === "darwin" ? "Show in Finder" : "Open in Files";
  return (
    <span className="row-actions">
      <IconButton small={small} icon="copy" label="Copy path" onClick={() => copyText(path).then(() => toast("Path copied"))} />
      {command && (
        <IconButton small={small} icon="terminal" label={`Copy command: ${command}`}
          onClick={() => copyText(command).then(() => toast("Command copied. DiskLens never runs it: check it, then run it yourself."))} />
      )}
      <IconButton small={small} icon="open" label={openLabel}
        onClick={() => api.reveal(path).catch((e: Error) => toast(e.message, true))} />
    </span>
  );
}

export function Notice({ icon = "info", title, children, action }: { icon?: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="panel notice">
      <Icon name={icon} size={22} />
      <div>
        <div className="notice-title">{title}</div>
        {children && <div className="notice-text">{children}</div>}
        {action && <div className="notice-action">{action}</div>}
      </div>
    </div>
  );
}

/** Loads something and reloads it when `key` changes. */
export function useLoad<T>(load: () => Promise<T>, key: string): { data?: T; error?: Error & { code?: string }; loading: boolean } {
  const [state, setState] = useState<{ data?: T; error?: Error; loading: boolean; key?: string }>({ loading: true });
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    load().then(
      (data) => live && setState({ data, loading: false, key }),
      (error: Error) => live && setState({ error, loading: false, key }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state.key === key ? state : { loading: true };
}
