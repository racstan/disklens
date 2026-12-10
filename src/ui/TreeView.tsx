// The tree table: a Root's folders and files as an expandable, TreeSize-dense table. Children load lazily
// when a folder is opened. Keyboard: Up/Down move, Right opens, Left closes or goes to the parent, Enter
// toggles.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type ChildrenResult, type TreeRow } from "./api.ts";
import { bytes, count, day, percent } from "./format.ts";
import { Icon } from "./Icon.tsx";
import { CulpritBadge, RowActions, StalePill } from "./parts.tsx";
import { remember, remembered } from "./theme.ts";
import { type SortCol, type SortState, sortRows } from "./tree.ts";

type NodeState = { status: "loading" } | { status: "loaded"; result: ChildrenResult } | { status: "error"; error: string };

type FlatRow =
  | { kind: "row"; key: string; depth: number; row: TreeRow; parentSize: number; parentKey?: string }
  | { kind: "loading" | "error" | "more"; key: string; depth: number; text: string; parentKey: string };

const rowKey = (r: TreeRow) => `${r.type}:${r.path}`;
const SORT_KEY = "disklens.treeSort";

export function TreeView({ root, platform, sizeLabel, snapshotKey }: { root: string; platform: string; sizeLabel: string; snapshotKey: string }) {
  const [nodes, setNodes] = useState<Map<string, NodeState>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(new Set([root]));
  const [selected, setSelected] = useState<string>(`folder:${root}`);
  const [sort, setSort] = useState<SortState>(() => remembered<SortState>(SORT_KEY, { col: "size", desc: true }));
  const loadingRef = useRef(new Set<string>());
  const bodyRef = useRef<HTMLDivElement>(null);

  const load = useCallback((path: string) => {
    if (loadingRef.current.has(path)) return;
    loadingRef.current.add(path);
    setNodes((m) => new Map(m).set(path, { status: "loading" }));
    api.children(path).then(
      (result) => setNodes((m) => new Map(m).set(path, { status: "loaded", result })),
      (e: Error) => setNodes((m) => new Map(m).set(path, { status: "error", error: e.message })),
    ).finally(() => loadingRef.current.delete(path));
  }, []);

  // A new Root or a new Snapshot starts afresh, with the Root open.
  useEffect(() => {
    loadingRef.current.clear();
    setNodes(new Map());
    setExpanded(new Set([root]));
    setSelected(`folder:${root}`);
    load(root);
  }, [root, snapshotKey, load]);

  const rootState = nodes.get(root);
  const rootResult = rootState?.status === "loaded" ? rootState.result : undefined;

  const flat = useMemo(() => {
    const out: FlatRow[] = [];
    if (!rootResult) return out;
    const rootRow: TreeRow = {
      name: rootResult.path,
      path: rootResult.path,
      type: "folder",
      size: rootResult.size,
      files: rootResult.files,
      folders: rootResult.folders,
    };
    const walk = (row: TreeRow, depth: number, parentSize: number, parentKey: string | undefined) => {
      const key = rowKey(row);
      out.push({ kind: "row", key, depth, row, parentSize, ...(parentKey ? { parentKey } : {}) });
      if (row.type !== "folder" || !expanded.has(row.path)) return;
      const state = nodes.get(row.path);
      if (!state || state.status === "loading") {
        out.push({ kind: "loading", key: `${key}/loading`, depth: depth + 1, text: "Loading...", parentKey: key });
      } else if (state.status === "error") {
        out.push({ kind: "error", key: `${key}/error`, depth: depth + 1, text: state.error, parentKey: key });
      } else {
        for (const child of sortRows(state.result.entries, sort)) walk(child, depth + 1, row.size, key);
        if (state.result.more > 0) {
          out.push({ kind: "more", key: `${key}/more`, depth: depth + 1, text: `${count(state.result.more)} smaller items not shown`, parentKey: key });
        }
      }
    };
    walk(rootRow, 0, rootRow.size, undefined);
    return out;
  }, [rootResult, nodes, expanded, sort]);

  const toggle = useCallback(
    (row: TreeRow, open?: boolean) => {
      if (row.type !== "folder") return;
      setExpanded((s) => {
        const next = new Set(s);
        const willOpen = open ?? !next.has(row.path);
        if (willOpen) {
          next.add(row.path);
          if (!nodes.has(row.path)) load(row.path);
        } else next.delete(row.path);
        return next;
      });
    },
    [nodes, load],
  );

  const setSortCol = (col: SortCol) => {
    const next: SortState = sort.col === col ? { col, desc: !sort.desc } : { col, desc: col !== "name" };
    setSort(next);
    remember(SORT_KEY, next);
  };

  // Keep the selected row in view when moving with the keyboard.
  useEffect(() => {
    const el = bodyRef.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(selected)}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const onKey = (e: React.KeyboardEvent) => {
    const rows = flat;
    const i = rows.findIndex((r) => r.key === selected);
    const cur = rows[i];
    const move = (j: number) => {
      const r = rows[Math.max(0, Math.min(rows.length - 1, j))];
      if (r) setSelected(r.key);
    };
    switch (e.key) {
      case "ArrowDown":
        move(i + 1);
        break;
      case "ArrowUp":
        move(i - 1);
        break;
      case "Home":
        move(0);
        break;
      case "End":
        move(rows.length - 1);
        break;
      case "ArrowRight":
        if (cur?.kind === "row" && cur.row.type === "folder") {
          if (!expanded.has(cur.row.path)) toggle(cur.row, true);
          else move(i + 1);
        }
        break;
      case "ArrowLeft":
        if (cur?.kind === "row" && cur.row.type === "folder" && expanded.has(cur.row.path) && cur.depth > 0) toggle(cur.row, false);
        else if (cur?.parentKey) setSelected(cur.parentKey);
        break;
      case "Enter":
        if (cur?.kind === "row") toggle(cur.row);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  if (rootState?.status === "error") {
    return <div className="panel tree-error">{rootState.error}</div>;
  }

  const head = (col: SortCol, label: string, className = "") => (
    <button type="button" className={`th ${className} ${sort.col === col ? "sorted" : ""}`} onClick={() => setSortCol(col)}
      aria-sort={sort.col === col ? (sort.desc ? "descending" : "ascending") : "none"}>
      {label}
      {sort.col === col && <Icon name={sort.desc ? "arrowDown" : "arrowUp"} size={12} />}
    </button>
  );

  return (
    <div className="panel tree-panel">
      <div className="tree" role="treegrid" aria-label={`Folders and files in ${root}`} tabIndex={0} onKeyDown={onKey} ref={bodyRef}>
        <div className="tree-head" role="row">
          {head("name", "Name", "c-name")}
          {head("size", sizeLabel, "c-num c-size")}
          {head("files", "Files", "c-num")}
          {head("folders", "Folders", "c-num")}
          <span className="th c-pct">% of parent</span>
          {head("modified", "Last modified", "c-date")}
          <span className="th c-culprit">Culprit</span>
        </div>
        {!rootResult && <div className="tree-row placeholder"><span className="c-name">Loading {root}...</span></div>}
        {flat.map((r) => {
          if (r.kind !== "row") {
            return (
              <div key={r.key} data-key={r.key} role="row" className={`tree-row placeholder ${r.kind} ${selected === r.key ? "selected" : ""}`}
                onClick={() => setSelected(r.key)}>
                <span className="c-name" style={{ paddingLeft: 8 + r.depth * 16 + 20 }}>{r.text}</span>
              </div>
            );
          }
          const { row, depth } = r;
          const isFolder = row.type === "folder";
          const open = isFolder && expanded.has(row.path);
          const pct = percent(row.size, r.parentSize);
          const small = row.type === "other files";
          return (
            <div key={r.key} data-key={r.key} role="row" aria-level={depth + 1} aria-expanded={isFolder ? open : undefined}
              aria-selected={selected === r.key}
              className={`tree-row ${selected === r.key ? "selected" : ""} ${small ? "small-files" : ""} ${row.culprit?.stale ? "is-stale" : ""}`}
              onClick={() => setSelected(r.key)} onDoubleClick={() => toggle(row)}>
              <span className="c-name" style={{ paddingLeft: 8 + depth * 16 }}>
                {Array.from({ length: depth }, (_, g) => (
                  <span key={g} className="guide" style={{ left: 8 + g * 16 + 7 }} />
                ))}
                {isFolder ? (
                  <button type="button" className={`chev ${open ? "open" : ""}`} aria-label={open ? "Close" : "Open"} tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelected(r.key);
                      toggle(row);
                    }}>
                    <Icon name="chevronRight" size={12} />
                  </button>
                ) : (
                  <span className="chev-space" />
                )}
                <Icon name={isFolder ? (open ? "folderOpen" : "folder") : small ? "files" : "file"} size={14} className={isFolder ? "ic-folder" : "ic-file"} />
                <span className="name" title={row.path}>{small ? "Smaller files" : row.name}</span>
                {!small && <RowActions small path={row.path} platform={platform} {...(row.culprit?.command ? { command: row.culprit.command } : {})} />}
              </span>
              <span className="c-num c-size">{bytes(row.size)}</span>
              <span className="c-num">{count(row.files)}</span>
              <span className="c-num">{count(row.folders)}</span>
              <span className="c-pct">
                <span className="bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
                <span className="pct">{pct.toFixed(1)}%</span>
              </span>
              <span className="c-date">{day(row.modified)}</span>
              <span className="c-culprit">
                {row.culprit && <CulpritBadge kind={row.culprit.kind} name={row.culprit.kindName} />}
                {row.culprit?.stale && <StalePill />}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
