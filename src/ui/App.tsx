// The Dashboard's frame: top bar (Root, Snapshot age, Rescan, scan progress, theme), a collapsible sidebar
// (views, drives, saved Roots; the choice is remembered) and the chosen view.
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type Drive, type Info, type OverviewWithoutRoot, type ScanJob } from "./api.ts";
import { CulpritsView } from "./CulpritsView.tsx";
import { bytes, count, percent, shortAge } from "./format.ts";
import { GrowthView } from "./GrowthView.tsx";
import { Icon, type IconName } from "./Icon.tsx";
import { Notice, useToast } from "./parts.tsx";
import { SettingsView } from "./SettingsView.tsx";
import { SPONSOR_LINKS, SponsorMenu } from "./Sponsor.tsx";
import { applyTheme, loadTheme, remember, remembered, type ThemeChoice } from "./theme.ts";
import { TreeView } from "./TreeView.tsx";

type View = "tree" | "culprits" | "growth" | "settings";
const VIEWS: Array<{ id: View; label: string; icon: IconName }> = [
  { id: "tree", label: "Tree", icon: "tree" },
  { id: "culprits", label: "Culprits", icon: "culprit" },
  { id: "growth", label: "Growth", icon: "growth" },
  { id: "settings", label: "Settings", icon: "settings" },
];

const viewFromHash = (): View => {
  const v = location.hash.replace(/^#\/?/, "").split("?")[0] as View;
  return VIEWS.some((x) => x.id === v) ? v : "tree";
};

/** On a phone the sidebar is a drawer over the page: it starts closed and closes after a choice. */
const phone = () => matchMedia("(max-width: 760px)").matches;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const active = (s: ScanJob) => s.status === "running" || s.status === "queued";

export function App() {
  const toast = useToast();
  const [info, setInfo] = useState<Info>();
  const [overview, setOverview] = useState<OverviewWithoutRoot>();
  const [loadError, setLoadError] = useState<string>();
  const [view, setView] = useState<View>(viewFromHash);
  const [root, setRoot] = useState<string | undefined>(() => remembered<string | undefined>("disklens.root", undefined));
  const [collapsed, setCollapsed] = useState(() => (phone() ? true : remembered("disklens.sidebarCollapsed", false)));
  const [theme, setTheme] = useState<ThemeChoice>(loadTheme);
  const [scans, setScans] = useState<ScanJob[]>([]);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const [newRoot, setNewRoot] = useState<string>();
  // Forgetting asks twice: the first click arms it ("all" for every Root), the second deletes.
  const [armed, setArmed] = useState<string>();
  const [showNetwork, setShowNetwork] = useState(false);
  const wasActive = useRef(new Set<string>());

  const refresh = useCallback(() => {
    api.overview().then(setOverview, (e: Error) => setLoadError(e.message));
  }, []);

  useEffect(() => {
    api.info().then(setInfo, (e: Error) => setLoadError(e.message));
    refresh();
    const onHash = () => setView(viewFromHash());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, [refresh]);

  // Follow the theme of the system when "System" is chosen.
  useEffect(() => {
    applyTheme(theme);
    if (theme !== "system") return;
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = () => applyTheme("system");
    // Some browsers and embedded views miss the change event, so also check again when the page gets focus.
    mq.addEventListener("change", on);
    addEventListener("focus", on);
    document.addEventListener("visibilitychange", on);
    return () => {
      mq.removeEventListener("change", on);
      removeEventListener("focus", on);
      document.removeEventListener("visibilitychange", on);
    };
  }, [theme]);

  // Scan progress: poll quickly while a Scan runs, slowly otherwise (to see Scans by the CLI or an Agent).
  const anyActive = scans.some(active);
  useEffect(() => {
    let live = true;
    const tick = () =>
      api.scans().then(
        (r) => {
          if (!live) return;
          setScans(r.scans);
          const now = new Set(r.scans.filter(active).map((s) => s.root.toLowerCase()));
          for (const s of r.scans) {
            const key = s.root.toLowerCase();
            if (wasActive.current.has(key) && !now.has(key)) {
              if (s.status === "failed") toast(`The Scan of ${s.root} failed: ${s.error ?? "unknown error"}`, true);
              else toast(`The Scan of ${s.root} is done`);
              refresh();
            }
          }
          wasActive.current = now;
        },
        () => undefined,
      );
    void tick();
    const id = setInterval(tick, anyActive ? 1000 : 5000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [anyActive, refresh, toast]);

  const snapshots = useMemo(() => [...(overview?.snapshots ?? [])].sort((a, b) => a.root.localeCompare(b.root)), [overview]);
  const drives = overview?.drives ?? [];
  const networkDrives = drives.filter((d) => d.kind === "network");
  const driveButton = (d: Drive) => {
    const scanned = snapshots.some((s) => same(s.root, d.mount));
    const tip = `${d.mount}: ${bytes(d.free)} free of ${bytes(d.total)}${d.note ? `. ${d.note}` : ""}`;
    return (
      <button key={d.mount} type="button" className={`side-item drive ${root && same(root, d.mount) ? "on" : ""}`} title={tip} onClick={() => choose(d.mount)}>
        <Icon name="drive" size={16} />
        <span className="label side-main">
          <span className="side-row">
            <span className="mono">{d.mount}</span>
            {d.kind === "network" && <span className="badge" title={d.note}>Network</span>}
            {d.kind === "removable" && <span className="badge">USB</span>}
            {d.rotational && <span className="badge" title="Spinning hard drive: scanned in sequential mode">HDD</span>}
            <span className="side-meta">{bytes(d.free)} free</span>
          </span>
          <span className="mini-bar"><span style={{ width: `${percent(d.used, d.total)}%` }} /></span>
          <span className="side-meta">{scanned ? "Scanned" : "Not scanned"} · {bytes(d.total)}</span>
        </span>
      </button>
    );
  };

  // Pick a Root: the remembered one if it's still known, else the biggest scanned Root.
  useEffect(() => {
    if (!overview) return;
    const known = (r: string) => overview.snapshots.some((s) => same(s.root, r)) || overview.drives.some((d) => same(d.mount, r));
    if (root && known(root)) return;
    const biggest = [...overview.snapshots].sort((a, b) => b.size - a.size)[0];
    setRoot(biggest?.root);
  }, [overview, root]);

  const choose = (r: string) => {
    setRoot(r);
    remember("disklens.root", r);
    if (phone()) setCollapsed(true);
  };
  const go = (v: View) => {
    location.hash = `#/${v}`;
    setView(v);
  };
  const toggleSidebar = () => {
    setCollapsed((c) => {
      if (!phone()) remember("disklens.sidebarCollapsed", !c);
      return !c;
    });
  };

  const scan = async (path: string) => {
    try {
      const r = await api.scan(path);
      setScans((s) => [...s.filter((x) => !r.scans.some((y) => same(x.root, y.root))), ...r.scans]);
      for (const j of r.scans) if (active(j)) wasActive.current.add(j.root.toLowerCase());
      for (const j of r.scans) if (j.status === "failed") toast(`The Scan of ${j.root} failed: ${j.error ?? "unknown error"}`, true);
      const job = r.scans[0];
      if (job) choose(job.root);
      toast(job?.otherProcess ? `${job.root} is already being scanned by another DiskLens program` : `Scanning ${job?.root ?? path}`);
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const forget = async (r: string | "all") => {
    if (armed !== r) {
      setArmed(r);
      return;
    }
    setArmed(undefined);
    try {
      if (r === "all") await api.deleteSaved();
      else await api.forget(r);
      toast(r === "all" ? "Every Snapshot deleted" : `Snapshots of ${r} deleted`);
      setSettingsVersion((v) => v + 1);
      refresh();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const snapshot = root ? snapshots.find((s) => same(s.root, root)) : undefined;
  const job = root ? scans.find((s) => same(s.root, root)) : undefined;
  const scanning = job && active(job) ? job : undefined;
  const rootDrive = root ? drives.find((d) => same(d.mount, root)) : undefined;
  const armedScan = !!root && armed === `scan:${root}`;
  // A network drive needs a second click: it is slow, reads another computer and can double-count.
  const scanClick = (r: string) => (rootDrive?.kind === "network" && !armedScan ? setArmed(`scan:${r}`) : scan(r));
  const snapshotKey = snapshot?.takenAt ?? "none";

  if (loadError) {
    return (
      <div className="fatal">
        <Notice icon="warning" title="The Dashboard server isn't answering">{loadError}. Is `disklens ui` still running?</Notice>
      </div>
    );
  }

  const title = VIEWS.find((v) => v.id === view)!.label;
  const platform = info?.platform ?? "";
  const body = () => {
    if (view === "settings") return <SettingsView onChanged={() => { refresh(); setSettingsVersion((v) => v + 1); }} />;
    if (!overview) return <div className="loading-line">Loading...</div>;
    if (!root) {
      return (
        <Notice icon="scan" title="Scan a drive or a folder to begin">
          DiskLens reads your disk with gdu and keeps the result as a Snapshot. Pick a drive in the sidebar, or give a folder below.
          <ScanForm onScan={scan} />
        </Notice>
      );
    }
    if (!snapshot) {
      return (
        <Notice icon="scan" title={scanning ? `Scanning ${root}...` : job?.status === "failed" ? `The Scan of ${root} failed` : `There is no Snapshot of ${root} yet`}
          action={!scanning && <button type="button" className={`btn primary ${armedScan ? "armed" : ""}`} onBlur={() => setArmed(undefined)}
            onClick={() => scanClick(root)}>
            <Icon name="scan" size={15} />{armedScan ? "Click again to scan anyway" : `Scan ${root}`}</button>}>
          {rootDrive?.kind === "network" && !scanning && <span className="scan-error block"><Icon name="warning" size={14} />{rootDrive.note}.</span>}
          {scanning
            ? "The tree appears here when the Scan is done."
            : job?.status === "failed"
              ? <span className="scan-error"><Icon name="warning" size={14} />The last Scan failed: {job.error ?? "unknown error"}</span>
              : "Scan it to see where its space went. DiskLens only reads; it never deletes anything."}
        </Notice>
      );
    }
    const key = `${snapshotKey}|${settingsVersion}`;
    if (view === "tree") return <TreeView root={snapshot.root} platform={platform} sizeLabel={info?.sizeLabel ?? "Size"} snapshotKey={key} />;
    if (view === "culprits") return <CulpritsView root={snapshot.root} platform={platform} snapshotKey={key} />;
    return <GrowthView root={snapshot.root} platform={platform} snapshotKey={key} />;
  };

  return (
    <div className={`app ${collapsed ? "side-collapsed" : ""}`}>
      <header className="topbar">
        <button type="button" className="icon-btn" onClick={toggleSidebar} aria-label={collapsed ? "Show the sidebar" : "Collapse the sidebar"}
          title={collapsed ? "Show the sidebar" : "Collapse the sidebar"}>
          <Icon name="sidebar" size={17} />
        </button>
        <a className="brand" href="#/tree" onClick={() => go("tree")}>
          <img src="/favicon.svg" alt="" width={24} height={24} />
          <span>DiskLens</span>
        </a>
        {root && view !== "settings" && (
          <div className="crumb">
            <span className="crumb-root mono" title={root}>{root}</span>
            {snapshot && <span className="crumb-age"><Icon name="clock" size={12} />{shortAge(snapshot.age)}</span>}
          </div>
        )}
        <div className="spacer" />
        {scanning && <ScanProgress job={scanning} />}
        {root && view !== "settings" && !scanning && (
          <button type="button" className={`btn primary ${armedScan ? "armed" : ""}`} onClick={() => scanClick(root)} onBlur={() => setArmed(undefined)}
            title={rootDrive?.kind === "network" ? rootDrive.note : undefined}>
            <Icon name="refresh" size={15} />
            {armedScan ? "Click again" : snapshot ? "Rescan" : "Scan"}
          </button>
        )}
        <SponsorMenu />
        <div className="segmented theme" role="radiogroup" aria-label="Theme">
          {([["system", "computer"], ["light", "sun"], ["dark", "moon"]] as const).map(([t, icon]) => (
            <button key={t} type="button" role="radio" aria-checked={theme === t} className={theme === t ? "on" : ""} title={t[0]!.toUpperCase() + t.slice(1)}
              aria-label={t} onClick={() => setTheme(t)}>
              <Icon name={icon} size={14} />
            </button>
          ))}
        </div>
      </header>

      <aside className="sidebar" aria-label="Sidebar">
        <nav className="nav">
          {VIEWS.map((v) => (
            <a key={v.id} href={`#/${v.id}`} className={view === v.id ? "on" : ""} title={v.label} onClick={() => {
                setView(v.id);
                if (phone()) setCollapsed(true);
              }}>
              <Icon name={v.icon} size={17} />
              <span className="label">{v.label}</span>
            </a>
          ))}
        </nav>
        <div className="side-section">
          <h3 className="label">Drives</h3>
          {drives.filter((d) => d.kind !== "network").map(driveButton)}
          {networkDrives.length > 0 && (
            <>
              <button type="button" className="link-btn side-group" aria-expanded={showNetwork} onClick={() => setShowNetwork((v) => !v)}
                title="Network drives are slow to scan and can double-count files">
                <span className="label">{showNetwork ? "Hide" : "Show"} network drives ({networkDrives.length})</span>
              </button>
              {showNetwork && networkDrives.map(driveButton)}
            </>
          )}
        </div>
        <div className="side-section">
          <div className="label side-head">
            <h3>Saved Roots</h3>
            {snapshots.length > 0 && (
              <button type="button" className={`link-btn ${armed === "all" ? "armed" : ""}`} onClick={() => forget("all")} onBlur={() => setArmed(undefined)}
                title="Delete DiskLens's Snapshots of every Root (your folders are not touched)">
                {armed === "all" ? "Click again to clear" : "Clear all"}
              </button>
            )}
          </div>
          {overview && snapshots.length === 0 && <div className="label side-empty">None yet</div>}
          {snapshots.map((s) => {
            const busy = scans.some((j) => same(j.root, s.root) && active(j));
            return (
              <div key={s.root} className="side-entry">
                <button type="button" className={`side-item ${root && same(root, s.root) ? "on" : ""}`} title={`${s.root}: ${bytes(s.size)}, ${s.age}`}
                  onClick={() => choose(s.root)}>
                  <Icon name="folder" size={16} />
                  <span className="label side-main">
                    <span className="side-row"><span className="mono side-path">{s.root}</span>{busy && <span className="live-dot" title="Scanning" />}</span>
                    <span className="side-meta">{armed === s.root ? "Click the bin again to forget" : `${bytes(s.size)} · ${shortAge(s.age)}`}</span>
                  </span>
                </button>
                {!busy && (
                  <button type="button" className={`label forget-btn ${armed === s.root ? "armed" : ""}`} onClick={() => forget(s.root)} onBlur={() => setArmed(undefined)}
                    aria-label={armed === s.root ? `Confirm: forget ${s.root}` : `Forget ${s.root}`}
                    title={armed === s.root ? "Click again to delete its Snapshots" : "Forget this Root (deletes DiskLens's Snapshots of it; your folders are not touched)"}>
                    <Icon name="trash" size={14} />
                  </button>
                )}
              </div>
            );
          })}
          {newRoot === undefined ? (
            <button type="button" className="side-item add" onClick={() => setNewRoot("")} title="Scan a folder">
              <Icon name="plus" size={16} />
              <span className="label">Scan a folder</span>
            </button>
          ) : (
            <div className="label side-form">
              <ScanForm autoFocus onScan={(p) => { setNewRoot(undefined); void scan(p); }} onCancel={() => setNewRoot(undefined)} />
            </div>
          )}
        </div>
        <div className="label side-sponsor">
          <Icon name="heart" size={12} />
          {SPONSOR_LINKS.map((l, i) => (
            <span key={l.href}>{i > 0 && " · "}<a href={l.href} target="_blank" rel="noopener noreferrer">{l.label}</a></span>
          ))}
        </div>
        <button type="button" className="side-collapse" onClick={toggleSidebar} aria-label={collapsed ? "Show the sidebar" : "Collapse the sidebar"}>
          <Icon name={collapsed ? "chevronRight" : "chevronLeft"} size={15} />
          <span className="label">Collapse</span>
        </button>
      </aside>

      <main className={`main ${view === "tree" ? "wide" : ""}`}>
        <div className="page-head">
          <h1>{title}</h1>
          {view !== "settings" && snapshot && (
            <p className="page-sub">
              {bytes(snapshot.size)} in {count(snapshot.items)} items · Snapshot taken {shortAge(snapshot.age)}. Read-only: DiskLens never deletes anything.
            </p>
          )}
        </div>
        {body()}
      </main>
    </div>
  );
}

function ScanProgress({ job }: { job: ScanJob }) {
  const pct = job.expectedItems && job.items ? Math.min(99, (job.items / job.expectedItems) * 100) : undefined;
  const text = job.otherProcess
    ? "Another DiskLens program is scanning"
    : job.status === "queued"
      ? "Waiting to scan"
      : job.phase === "indexing"
        ? `Indexing ${count(job.items)} items`
        : "Reading the disk";
  return (
    <div className="scan-progress" role="status">
      <span className="scan-text">{text}{job.elapsedMs ? ` · ${Math.round(job.elapsedMs / 1000)} s` : ""}</span>
      <span className={`progress ${pct === undefined ? "indeterminate" : ""}`}><span style={{ width: pct === undefined ? "40%" : `${pct}%` }} /></span>
    </div>
  );
}

function ScanForm({ onScan, onCancel, autoFocus }: { onScan: (path: string) => void; onCancel?: () => void; autoFocus?: boolean }) {
  const [path, setPath] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (path.trim()) onScan(path.trim());
  };
  return (
    <form className="scan-form" onSubmit={submit}>
      <input className="input mono" placeholder={navigator.platform.startsWith("Win") ? "C:\\Users\\you\\Code" : "~/Code"} value={path} autoFocus={autoFocus} onChange={(e) => setPath(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onCancel?.()} aria-label="Folder to scan" />
      <button type="submit" className="btn primary" disabled={!path.trim()}>Scan</button>
    </form>
  );
}
