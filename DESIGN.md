<!-- Copied from racstan/design-md designs/product/disklens/DESIGN.md at commit f3206cb. Change it there first, then copy it here. -->
---
# DiskLens's look and feel for its Dashboard (a local web page that browses a disk Snapshot as a tree).
# Layout, type scale, spacing, heavy borders and offset shadows come from the family (see ../multimouse and
# ../aiusagedashboard); the colour is new: a teal accent on ink (dark) and warm cream (light); the theme follows the system by default.
# The tree table is dense like TreeSize Free, but every row can carry a Culprit badge and a Stale mark.
# 2026-12-10.
version: alpha
name: disklens
description: "A dense, calm disk-space explorer: a TreeSize-style tree table with % of parent bars inside the family's bold boxes and offset shadows, teal on ink in dark and teal on warm cream in light, following the system theme by default."
default-theme: system          # follows the system by default; System / Light / Dark switch in the top bar, remembered
colors:
  dark:
    background: "#0B0F12"      # ink, a touch of teal in the black
    surface: "#131A1E"
    surface-2: "#1A2329"       # table header, inputs, zebra rows
    hover: "#22303A"
    selected: "#123B3A"        # selected tree row
    border: "#2A3842"          # hairlines between table rows and cells
    border-strong: "#2DD4BF"   # heavy panel borders and the offset shadow glow teal in the dark
    text: "#F2F5F7"
    text-muted: "#D2DAE0"      # no grey text: secondary text is smaller or lighter weight, not paler
    primary: "#2DD4BF"         # teal: buttons, active nav, focus ring, % bars
    on-primary: "#0B0F12"      # ink on teal (never white)
    primary-soft: "#0F2A2A"
    link: "#5EEAD4"
    bar-track: "#22303A"       # the empty part of a % of parent bar
    success: "#34D399"
    warning: "#FBBF24"         # Stale
    danger: "#FB7185"
    live: "#4ADE80"
  light:
    background: "#FBF7EA"      # warm cream, as the family
    surface: "#FFFFFF"
    surface-2: "#F3EDD7"
    hover: "#EBE3C4"
    selected: "#CFF3EC"
    border: "#DDD3AE"
    border-strong: "#14191D"   # ink borders and shadow
    text: "#14191D"
    text-muted: "#14191D"
    primary: "#0F766E"         # deep teal: readable as text and as a fill on cream
    on-primary: "#FFFFFF"
    primary-soft: "#D5F5EF"
    link: "#0F5F59"
    bar-track: "#EBE3C4"
    success: "#0F8A5F"
    warning: "#B45309"
    danger: "#C8102E"
    live: "#16A34A"
  # Culprit kind badges: one hue per group of kinds, always with the kind's name in the badge (never colour
  # alone). Tinted fill at 18%, 1.5px border and text in the full colour.
  badge:
    dark:  { deps: "#60A5FA", build: "#C084FC", cache: "#F472B6", vm: "#FB923C", cloud: "#38BDF8", other: "#A3E635" }
    light: { deps: "#1D4ED8", build: "#7E22CE", cache: "#BE185D", vm: "#C2410C", cloud: "#0369A1", other: "#4D7C0F" }
  # Stale mark: a warning-coloured "Stale" pill with a clock icon, shown after the Culprit badge.
typography:
  family: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'
  mono: 'ui-monospace, "Cascadia Code", Consolas, "SF Mono", Menlo, monospace'   # paths, commands, times
  sizes: { s: 12px, m: 14px, l: 16px, xl: 24px }
  table: 13px                  # the tree table only: denser than body text, tabular-nums for every number
  weights: { body: 400, label: 600, title: 700 }
  page-title: { size: 24px, weight: 700, lineHeight: 1.25, letterSpacing: -0.015em }
spacing: { s1: 4px, s2: 8px, s3: 12px, s4: 16px, s5: 24px, s6: 32px, s7: 48px }
radius: { r: 12px, r-s: 8px, pill: 999px }
borders:
  heavy: "2px solid border-strong"
  shadow: "4px 4px 0 <border-strong>"
motion:
  ease: "cubic-bezier(.2, .7, .2, 1)"
  page-in: "rise 240ms: fade + 6px upward"
  hover-lift: "panels translate(-2px,-2px) and grow the shadow to 6px 6px on hover; never the tree table rows"
  expand: "tree children appear at once; a 120ms chevron rotation is the only motion in the table"
  respects: prefers-reduced-motion
---

## Layout

- **Top bar** (52px): brand mark and "DiskLens", the Snapshot's Root and age ("C:\Programming · 2 h ago"),
  a Rescan button (primary), scan progress when a Scan runs, theme switch (System / Light / Dark).
- **Sidebar** (248px, collapsible to icons-only 56px, drawer on phones, choice remembered): views (Tree,
  Culprits, Growth, Settings), then **Drives** (letter, label, a used/total bar and free space) and
  **Saved Roots** (path, size, Snapshot age, a dot when a Scan runs). Active link: primary-soft fill,
  600 weight, a 3px primary bar on the left.
- **Main** is full width for the Tree (the table needs it) and max 1200px for the other views,
  24px top padding, a 24px page title, then panels.

## Components

- **Tree table** (the heart of the page; TreeSize-dense):
  - Lives in one panel with heavy border and shadow; the table itself has no inner shadows.
  - Rows 26px high, 13px text, tabular-nums; hairline `border` between rows, no zebra (the bars carry the eye).
  - Columns: Name (chevron, folder/file icon, name; indented 16px per level, with faint 1px guide lines
    in `border`), Size (right-aligned, labelled "Size" on Windows, "Disk usage" elsewhere), Files, Folders,
    % of parent (a 120px bar in primary on `bar-track`, 6px high, with the number to its right), Last modified
    (mono, "Dec 7, 2026"), Culprit (badge, then Stale pill).
  - Sticky surface-2 header, 12px/600, sortable by clicking (Size descending is the default); the sorted
    header shows an arrow.
  - Chevron rotates on expand; children load lazily, with a one-row "Loading..." placeholder.
    Folders the Snapshot stops at (files below the index size) show "N small files" as a muted child row.
  - Selected row: `selected` fill with a 3px primary bar on the left. Keyboard: Up/Down move,
    Right expands, Left collapses or goes to the parent, Enter toggles.
  - Row actions (on hover and on the selected row, right-aligned in the Name cell, icon buttons 22px):
    Copy path, Copy command (only for a Culprit with one), Open in Explorer / Finder / Files.
- **Culprit badge**: pill, 11px/600, tinted fill at 18%, 1.5px border, text in the badge colour; the kind's
  name ("Node dependencies"). Stale pill follows it in warning with a clock icon.
- **Culprit group** (Culprits view): a panel per kind, Stale groups first; the header shows the kind,
  the total size, the count and the how-to-free note; rows are the Culprits (path in mono, size, Stale,
  project last changed), each with Copy path / Copy command / Open.
- **Growth row**: path, before, after, change; growth in danger with "+", shrink in success with "-".
- **Empty / notice**: a panel with an icon, one sentence and at most one button ("Scan C:\Programming").
- **Panel**: surface fill, heavy border, 12px radius, 4px offset shadow, 16px padding, section title 14px/600.
- **Buttons**: primary = teal fill, on-primary text, 2px border-strong border, 8px radius, a 2px offset shadow
  that flattens when pressed; ghost = surface with `border`; danger = danger text and border, filled on hover.
  Icon buttons 28px (22px inside the table). Segmented control: chosen segment in primary.
- **Progress**: a 6px bar in primary with an items-read count in mono; indeterminate stripes while indexing.
- **Form rows** (Settings): label 14px/600, helper 12px below, control at the right; switches are 40x22 pills,
  on = primary. A confirm panel (danger border) appears inline for anything that removes saved data.
- **Focus**: 3px outline in primary with a 2px offset on every control and on the selected table row.

## Voice

Plain and short, in the GLOSSARY's words: Root, Scan, Snapshot, Culprit, Stale, Growth, Keep Snapshots.
Sizes in units of 1024 with one decimal: "8.6 GB", "512 KB". Ages as "2 h ago", "3 days ago". DiskLens never
deletes: actions say "Copy command", "Open in Explorer", never "Delete" or "Clean".
