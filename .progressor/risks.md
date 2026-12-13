# Risks

## r1 Huge JSON from full-drive scans
- likelihood: high
- impact: medium
- reduce it by: Stream-parse gdu output straight into SQLite (never JSON.parse the whole file); test on all of C:\ (~330 MB) early.
- owner: your AI
- goals: scan-index-culprits
- status: open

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
- reduce it by: Conservative match rules with tests on real folders, Stale marking, and read-only design so a wrong label never deletes anything.
- owner: your AI
- goals: scan-index-culprits
- status: open
