// Growth: how the Root and its sub-folders changed since the previous Snapshot.
import { api, ApiError } from "./api.ts";
import { bytes, shortAge } from "./format.ts";
import { Notice, RowActions, useLoad } from "./parts.tsx";

const signed = (n: number) => (n > 0 ? `+${bytes(n)}` : bytes(n));

export function GrowthView({ root, platform, snapshotKey }: { root: string; platform: string; snapshotKey: string }) {
  const { data, error, loading } = useLoad(() => api.growth(root), `${root}|${snapshotKey}`);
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
                  {e.name}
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
