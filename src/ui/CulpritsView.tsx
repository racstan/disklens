// Culprits under the Root, one panel per kind: kinds with Stale Culprits first, each with its how-to-free
// note. DiskLens never deletes: the rows offer Copy path, Copy command and Open.
import { useState } from "react";
import { api, type CulpritItem, type CulpritKindSummary } from "./api.ts";
import { bytes, count, day } from "./format.ts";
import { CulpritBadge, Notice, RowActions, StalePill, useLoad } from "./parts.tsx";
import { groupCulprits } from "./tree.ts";

const FOLDED = 6;

export function CulpritsView({ root, platform, snapshotKey }: { root: string; platform: string; snapshotKey: string }) {
  const { data, error, loading } = useLoad(() => api.culprits(root), `${root}|${snapshotKey}`);
  const [open, setOpen] = useState<Set<string>>(new Set());
  if (error) return <Notice icon="warning" title="Couldn't load the Culprits">{error.message}</Notice>;
  if (loading || !data) return <div className="loading-line">Loading Culprits...</div>;
  if (data.kinds.length === 0) {
    return <Notice title="No Culprits here">Nothing under {root} matches a known reason for using space. The Tree shows where the space went.</Notice>;
  }
  const groups = groupCulprits<CulpritKindSummary, CulpritItem>(data.kinds, data.items);
  const stale = data.kinds.reduce((s, k) => s + k.staleSize, 0);
  return (
    <>
      <div className="summary-row">
        <div className="stat panel"><span className="stat-label">Culprits in all</span><span className="stat-value">{bytes(data.size)}</span></div>
        <div className="stat panel stat-stale"><span className="stat-label">Stale (no change for {data.staleAgeDays} days)</span><span className="stat-value">{bytes(stale)}</span></div>
        <div className="stat panel"><span className="stat-label">Kinds</span><span className="stat-value">{count(data.kinds.length)}</span></div>
      </div>
      <div className="groups">
        {groups.map(({ kind, items }) => (
          <section key={kind.id} className="panel group">
            <header className="group-head">
              <div className="group-title">
                <CulpritBadge kind={kind.id} name={kind.name} />
                <span className="group-size">{bytes(kind.size)}</span>
                <span className="group-count">{count(kind.count)} {kind.count === 1 ? "place" : "places"}</span>
                {kind.staleCount > 0 && (
                  <span className="group-stale">
                    <StalePill /> {count(kind.staleCount)} of them, {bytes(kind.staleSize)}
                  </span>
                )}
              </div>
              <p className="how">{kind.howToFree}</p>
            </header>
            <div className="table">
              {(open.has(kind.id) ? items : items.slice(0, FOLDED)).map((item) => (
                <div key={item.path} className={`trow ${item.stale ? "is-stale" : ""}`}>
                  <span className="t-path mono" title={item.path}>{item.path}</span>
                  <span className="t-num">{bytes(item.size)}</span>
                  <span className="t-stale">{item.stale && <StalePill />}</span>
                  <span className="t-date" title={item.project ? `Project: ${item.project}` : undefined}>
                    {item.projectChanged ? `changed ${day(item.projectChanged)}` : ""}
                  </span>
                  <RowActions path={item.path} platform={platform} {...(item.command ? { command: item.command } : {})} />
                </div>
              ))}
              {items.length > FOLDED && (
                <button type="button" className="trow more"
                  onClick={() => setOpen((o) => {
                    const next = new Set(o);
                    if (next.has(kind.id)) next.delete(kind.id);
                    else next.add(kind.id);
                    return next;
                  })}>
                  {open.has(kind.id) ? "Show fewer" : `Show all ${count(items.length)}`}
                </button>
              )}
              {items.length < kind.count && <div className="trow note">{count(kind.count - items.length)} more not listed</div>}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
