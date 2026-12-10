// Settings: the fields of config.json. Switching Keep Snapshots off offers to delete the saved Snapshots
// (DiskLens's own files; never the User's).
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
    </div>
  );
}
