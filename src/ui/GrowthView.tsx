// Growth: how the Root and its sub-folders changed since the previous Snapshot. A folder that grew
// or shrank opens to show which of its own sub-folders changed.
import { useEffect, useState } from "react";
import { api, ApiError } from "./api.ts";
import { bytes, shortAge } from "./format.ts";
import { Notice, RowActions, useLoad } from "./parts.tsx";

const signed = (n: number) => (n > 0 ? `+${bytes(n)}` : bytes(n));

export function GrowthView({ root, platform, snapshotKey }: { root: string; platform: string; snapshotKey: string }) {
  const [at, setAt] = useState(root);
  useEffect(() => setAt(root), [root, snapshotKey]);
  const { data, error, loading } = useLoad(() => api.growth(at), `${at}|${snapshotKey}`);
  const trail = crumbs(root, at);
  if (error) {
    const plain = error instanceof ApiError && error.code === "no-growth";
    return (
      <Notice icon={plain ? "info" : "warning"} title={plain ? "No Growth to show yet" : "Couldn't load Growth"}>
        {error.message}
      </Notice>
    );
  }
  if (loading || !data) return <div className="loading-line">Loading Growth...</div>;
  return (
    <>
      <div className="summary-row">
        <div className="stat panel"><span className="stat-label">Before ({shortAge(data.previous.age)})</span><span className="stat-value">{bytes(data.before)}</span></div>
        <div className="stat panel"><span className="stat-label">Now ({shortAge(data.snapshot.age)})</span><span className="stat-value">{bytes(data.after)}</span></div>
        <div className={`stat panel ${data.change > 0 ? "stat-grew" : data.change < 0 ? "stat-shrank" : ""}`}>
          <span className="stat-label">Change</span>
          <span className="stat-value">{signed(data.change)}</span>
        </div>
      </div>
      {trail.length > 1 && (
        <nav className="growth-trail mono" aria-label="Folder">
          {trail.map((c, i) =>
            i < trail.length - 1 ? (
              <span key={c.path}>
                <button type="button" className="link-btn" onClick={() => setAt(c.path)}>{c.name}</button>
                <span className="sep">{sep(root)}</span>
              </span>
            ) : (
              <span key={c.path}>{c.name}</span>
            ),
          )}
        </nav>
      )}
      {data.entries.length === 0 ? (
        <Notice title="Nothing changed">No folder directly under {data.path} grew or shrank between the two Snapshots.</Notice>
      ) : (
        <section className="panel">
          <h2 className="panel-title">Folders that changed</h2>
          <div className="table growth">
            <div className="trow thead">
              <span className="t-path">Folder</span>
              <span className="t-num">Before</span>
              <span className="t-num">After</span>
              <span className="t-num">Change</span>
              <span />
            </div>
            {data.entries.map((e) => (
              <div key={e.path} className="trow">
                <span className="t-path mono" title={e.path}>
                  {e.status === "same" || e.status === "gone" ? (
                    e.name
                  ) : (
                    <button type="button" className="link-btn" onClick={() => setAt(e.path)} title={`What changed inside ${e.name}`}>
                      {e.name}
                    </button>
                  )}
                  {e.status === "new" ? " (new)" : e.status === "gone" ? " (gone)" : ""}
                </span>
                <span className="t-num">{bytes(e.before)}</span>
                <span className="t-num">{bytes(e.after)}</span>
                <span className={`t-num ${e.change > 0 ? "grew" : "shrank"}`}>{signed(e.change)}</span>
                {e.status !== "gone" ? <RowActions path={e.path} platform={platform} /> : <span />}
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

const sep = (root: string) => (root.includes("\\") ? "\\" : "/");

/** The folders from the Root down to `at`, for the breadcrumb. */
function crumbs(root: string, at: string): Array<{ name: string; path: string }> {
  const s = sep(root);
  const out = [{ name: root, path: root }];
  const rest = at.slice(root.length).split(/[\\/]/).filter(Boolean);
  let path = root;
  for (const name of rest) {
    path = path.endsWith(s) ? path + name : path + s + name;
    out.push({ name, path });
  }
  return out;
}
