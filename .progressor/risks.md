# Risks

## r1 Huge JSON from full-drive scans
- likelihood: high
- impact: medium
- reduce it by: gdu's JSON is stream-parsed entry by entry into SQLite (never JSON.parse'd whole); C:\Programming (1.3M items, 100 MB) indexes in about 5 s after gdu finishes. A full C:\ scan is not yet measured.
- owner: your AI
- goals: scan-index-culprits
- status: reduced

## r2 Unsigned gdu.exe flagged by antivirus
- likelihood: medium
- impact: medium
- reduce it by: Ship the exact upstream release with checksums verified in CI; document SmartScreen/Defender behaviour in the README.
- owner: your AI
- goals: gdu-on-npm
- status: open

## r3 Culprit rules mislabel live folders
- likelihood: medium
- impact: medium
- reduce it by: Rules need name plus surroundings (target only next to Cargo.toml/pom.xml, caches only at exact home paths), outermost match wins, Stale only when the project's .git-level folder has no change outside the Culprit. Tested on look-alikes and on a real scan of C:\Programming: 134 Culprits, none mislabelled.
- owner: your AI
- goals: scan-index-culprits
- status: reduced
