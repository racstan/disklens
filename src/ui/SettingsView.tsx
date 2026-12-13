// Settings: the fields of config.json. Switching Keep Snapshots off offers to delete the saved Snapshots
// (DiskLens's own files; never the User's). Quick Rescans are turned on through their own panel, which
// shows what they read first.
import { useEffect, useState } from "react";
import { api, type Config, type Settings } from "./api.ts";
import { bytes } from "./format.ts";
import { Notice, useToast } from "./parts.tsx";

const MB = 1024 * 1024;

export function SettingsView({ onChanged }: { onChanged: () => void }) {
  const toast = useToast();
  const [settings, setSettings] = useState<Settings>();
  const [error, setError] = useState<string>();
  const [offerDelete, setOfferDelete] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [draft, setDraft] = useState({ minMb: "", staleDays: "", ignored: "" });

  const take = (s: Settings) => {
    setSettings(s);
    setDraft({ minMb: String(s.config.indexMinFileSize / MB), staleDays: String(s.config.staleAgeDays), ignored: s.config.ignoredFolders.join("\n") });
  };
  useEffect(() => {
    api.settings().then(take, (e: Error) => setError(e.message));
  }, []);

  const save = async (changes: Partial<Config>, said = "Saved"): Promise<Settings | undefined> => {
    try {
      const s = await api.saveSettings(changes);
      take(s);
      toast(said);
      onChanged();
      return s;
    } catch (e) {
      toast((e as Error).message, true);
      return undefined;
    }
  };

  if (error) return <Notice icon="warning" title="Couldn't load the settings">{error}</Notice>;
  if (!settings) return <div className="loading-line">Loading settings...</div>;
  const c = settings.config;

  const saveFields = () => {
    const minMb = Number(draft.minMb);
    const staleDays = Number(draft.staleDays);
    if (draft.minMb.trim() === "" || !(minMb >= 0)) return toast("The smallest file size must be a number of MB, 0 or more.", true);
    if (!(staleDays > 0)) return toast("The stale age must be a number of days above 0.", true);
    void save({
      indexMinFileSize: Math.round(minMb * MB),
      staleAgeDays: staleDays,
      ignoredFolders: draft.ignored
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
    });
  };
  const dirty =
    draft.minMb !== String(c.indexMinFileSize / MB) || draft.staleDays !== String(c.staleAgeDays) || draft.ignored !== c.ignoredFolders.join("\n");

  return (
    <div className="settings">
      <section className="panel">
        <h2 className="panel-title">Snapshots</h2>
        <div className="form-row">
          <div>
            <label className="form-label" htmlFor="keep">Keep Snapshots</label>
            <div className="form-help">
              Save each Scan to disk, so the Dashboard, the CLI and Agents can read it later and Growth can compare it with the one before. Off: a
              Snapshot lives only in the program that made it.
            </div>
          </div>
          <button id="keep" type="button" role="switch" aria-checked={c.keepSnapshots} className={`switch ${c.keepSnapshots ? "on" : ""}`}
            onClick={async () => {
              const s = await save({ keepSnapshots: !c.keepSnapshots }, c.keepSnapshots ? "Keep Snapshots is off" : "Keep Snapshots is on");
              setOfferDelete(!!s && !s.config.keepSnapshots && s.savedSize > 0);
            }}>
            <span />
          </button>
        </div>
        {offerDelete && (
          <div className="confirm">
            <div>
              <div className="form-label">Delete the saved Snapshots too?</div>
              <div className="form-help">
                They take {bytes(settings.savedSize)} in {settings.dataDir}. This removes only DiskLens's own files; your folders are not touched.
                Without them there is no Growth until you scan again.
              </div>
            </div>
            <div className="confirm-actions">
              <button type="button" className="btn danger"
                onClick={async () => {
                  try {
                    const r = await api.deleteSaved();
                    setSettings({ ...settings, savedSize: r.savedSize });
                    setOfferDelete(false);
                    toast("Saved Snapshots deleted");
                    onChanged();
                  } catch (e) {
                    toast((e as Error).message, true);
                  }
                }}>
                Delete saved Snapshots
              </button>
              <button type="button" className="btn ghost" onClick={() => setOfferDelete(false)}>Keep them</button>
            </div>
          </div>
        )}
        <div className="form-row">
          <div>
            <div className="form-label">Saved Snapshots</div>
            <div className="form-help mono">{settings.dataDir}</div>
          </div>
          <span className="form-value">{bytes(settings.savedSize)}</span>
        </div>
        <div className="form-row">
          <div>
            <div className="form-label">Delete all Snapshots</div>
            <div className="form-help">
              Forgets every saved Root. This removes only DiskLens's own files; your folders are not touched. To forget one Root, use the bin next
              to it in the sidebar.
            </div>
          </div>
          <button type="button" className="btn danger" disabled={settings.savedSize === 0}
            onClick={async () => {
              if (!confirmAll) {
                setConfirmAll(true);
                return;
              }
              setConfirmAll(false);
              try {
                const r = await api.deleteSaved();
                setSettings({ ...settings, savedSize: r.savedSize });
                toast("Every Snapshot deleted");
                onChanged();
              } catch (e) {
                toast((e as Error).message, true);
              }
            }}
            onBlur={() => setConfirmAll(false)}>
            {confirmAll ? "Click again to delete" : "Delete all"}
          </button>
        </div>
      </section>

      <section className="panel">
        <h2 className="panel-title">Sizes</h2>
        <div className="form-row">
          <div>
            <div className="form-label">Size to show</div>
            <div className="form-help">Disk usage is what frees up when something is deleted. Apparent size is the bytes inside the files.</div>
          </div>
          <div className="segmented" role="radiogroup" aria-label="Size to show">
            {(["disk", "apparent"] as const).map((t) => (
              <button key={t} type="button" role="radio" aria-checked={c.sizeType === t} className={c.sizeType === t ? "on" : ""}
                onClick={() => c.sizeType !== t && void save({ sizeType: t })}>
                {t === "disk" ? "Disk usage" : "Apparent size"}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="panel">
        <h2 className="panel-title">Scanning</h2>
        <div className="form-row">
          <div>
            <label className="form-label" htmlFor="min">Smallest file to list (MB)</label>
            <div className="form-help">
              Files at least this big get their own row in the Tree; smaller ones are added up as "Smaller files". Folders are always listed. Takes
              effect at the next Scan.
            </div>
          </div>
          <input id="min" className="input num" inputMode="decimal" value={draft.minMb} onChange={(e) => setDraft({ ...draft, minMb: e.target.value })} />
        </div>
        <div className="form-row">
          <div>
            <label className="form-label" htmlFor="stale">Stale after (days)</label>
            <div className="form-help">A Culprit is Stale when its project has had no change outside it for this long.</div>
          </div>
          <input id="stale" className="input num" inputMode="numeric" value={draft.staleDays}
            onChange={(e) => setDraft({ ...draft, staleDays: e.target.value })} />
        </div>
        <div className="form-row column">
          <div>
            <label className="form-label" htmlFor="ignored">Folders to skip</label>
            <div className="form-help">One full path per line. Scans leave them out.</div>
          </div>
          <textarea id="ignored" className="input mono" rows={3} value={draft.ignored} onChange={(e) => setDraft({ ...draft, ignored: e.target.value })} />
        </div>
        <div className="form-actions">
          <button type="button" className="btn primary" disabled={!dirty} onClick={saveFields}>Save</button>
        </div>
      </section>

      {settings.quickRescans.supported && <QuickRescansPanel settings={settings} onSettings={take} onChanged={onChanged} />}
    </div>
  );
}

const ADMIN_HELP = {
  prompt: "Windows asks for admin rights at each quick Rescan.",
  task: "A background task, installed once, reads the change log when DiskLens asks: one prompt now, none later. Turning quick Rescans off removes it.",
};

/**
 * Quick Rescans (docs/adr/0005): off by default. Turning them on shows what they read first; on Windows
 * it also picks how they get admin rights and offers a bigger change log, behind one UAC prompt.
 */
function QuickRescansPanel({ settings, onSettings, onChanged }: { settings: Settings; onSettings: (s: Settings) => void; onChanged: () => void }) {
  const toast = useToast();
  const q = settings.quickRescans;
  const windows = q.warning.includes("Windows");
  const [asking, setAsking] = useState(false);
  const [admin, setAdmin] = useState<"prompt" | "task">(q.admin);
  const [grow, setGrow] = useState(true);
  const [busy, setBusy] = useState(false);

  const change = async (body: { on: boolean; admin?: "prompt" | "task"; growJournal?: boolean }, said: string) => {
    setBusy(true);
    try {
      const s = await api.quickRescans(body);
      onSettings(s);
      onChanged();
      if (s.error) toast(s.error, true);
      else toast(said);
      return !s.error;
    } catch (e) {
      toast((e as Error).message, true);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <h2 className="panel-title">Quick Rescans</h2>
      <div className="form-row">
        <div>
          <label className="form-label" htmlFor="quick">Quick Rescans</label>
          <div className="form-help">
            A Rescan updates only what the {windows ? "drive's change log" : "disk's record of file changes"} lists since the last Scan, instead of
            reading every folder again. When the log doesn't reach back that far, it takes a full Scan. Needs Keep Snapshots.
          </div>
        </div>
        <button id="quick" type="button" role="switch" aria-checked={q.on} className={`switch ${q.on ? "on" : ""}`}
          disabled={busy || (!q.on && !settings.config.keepSnapshots)}
          onClick={() => (q.on ? void change({ on: false }, "Quick Rescans are off") : setAsking(true))}>
          <span />
        </button>
      </div>
      {asking && !q.on && (
        <div className="confirm column">
          <div>
            <div className="form-label">Before you turn them on</div>
            <div className="form-help">{q.warning}</div>
          </div>
          {windows && (
            <>
              <div className="form-row">
                <div>
                  <div className="form-label">Admin rights</div>
                  <div className="form-help">{ADMIN_HELP[admin]}</div>
                </div>
                <AdminChoice value={admin} onChange={setAdmin} />
              </div>
              <div className="form-row">
                <div>
                  <label className="form-label" htmlFor="grow">Make the change log bigger</label>
                  <div className="form-help">
                    512 MB on each scanned drive, so it reaches back about a week instead of about half a day. It stays that size if you turn
                    quick Rescans off: Windows can't shrink a change log without wiping it.
                  </div>
                </div>
                <button id="grow" type="button" role="switch" aria-checked={grow} className={`switch ${grow ? "on" : ""}`} onClick={() => setGrow(!grow)}>
                  <span />
                </button>
              </div>
            </>
          )}
          <div className="confirm-actions">
            <button type="button" className="btn primary" disabled={busy}
              onClick={async () => {
                if (await change({ on: true, admin, growJournal: windows && grow }, "Quick Rescans are on")) setAsking(false);
              }}>
              {busy ? "Waiting for the admin prompt..." : "Turn on"}
            </button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setAsking(false)}>Cancel</button>
          </div>
        </div>
      )}
      {q.on && windows && (
        <div className="form-row">
          <div>
            <div className="form-label">Admin rights</div>
            <div className="form-help">
              {ADMIN_HELP[q.admin]}
              {q.enlarged.length > 0 && ` Change log made bigger on ${q.enlarged.map((v) => `${v}:`).join(", ")}.`}
            </div>
          </div>
          <AdminChoice value={q.admin} disabled={busy}
            onChange={(a) => a !== q.admin && void change({ on: true, admin: a }, a === "task" ? "Background task installed" : "The background task is removed")} />
        </div>
      )}
    </section>
  );
}

function AdminChoice({ value, onChange, disabled }: { value: "prompt" | "task"; onChange: (v: "prompt" | "task") => void; disabled?: boolean }) {
  return (
    <div className="segmented" role="radiogroup" aria-label="Admin rights">
      {(["prompt", "task"] as const).map((t) => (
        <button key={t} type="button" role="radio" aria-checked={value === t} className={value === t ? "on" : ""} disabled={disabled}
          onClick={() => onChange(t)}>
          {t === "prompt" ? "Ask each time" : "Background task"}
        </button>
      ))}
    </div>
  );
}
