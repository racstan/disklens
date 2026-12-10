# DiskLens never deletes anything

DiskLens is read-only on every surface (CLI, Dashboard and MCP server). It explains where space went and shows the command that would free it, but the User, or an Agent in its own shell, runs that command. This keeps an Agent working through MCP from ever being able to remove files from the User's drive. gdu's own delete, shell and file-view features stay switched off (`--no-delete`, `--no-spawn-shell`, `--no-view-file`).

The one exception is DiskLens's own Snapshots: the User can forget a Root or delete every Snapshot (Dashboard and `disklens forget`). That isn't offered over MCP, so Agents can't remove them either.
