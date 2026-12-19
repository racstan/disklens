# disklens

Explains where your disk space went, for people and AI agents: a CLI, an MCP server and a local dashboard, built on [gdu](https://github.com/dundee/gdu). Read-only: it never deletes anything.

This is the Python package of [disklens](https://github.com/racstan/disklens): the same program as on npm, under the same name, run with a bundled Node.js and the gdu binary for your computer (Windows, macOS and Linux, x64 and arm64), so you do not need Node installed.

```sh
uvx disklens scan ~
pipx install disklens       # or install it once
disklens ui
```

Add it to your MCP client as a stdio server:

```json
{ "mcpServers": { "disklens": { "command": "uvx", "args": ["disklens", "mcp"] } } }
```

It runs on your computer and uploads nothing. See the [full README](https://github.com/racstan/disklens#readme) for the commands and the MCP tools.

Licensed under PolyForm Noncommercial 1.0.0. gdu is MIT licensed; see THIRD_PARTY_NOTICES.md.
