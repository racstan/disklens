# Ship upstream gdu binaries as per-platform npm packages

DiskLens doesn't scan the disk itself. It runs the official, unmodified release binary of gdu (github.com/dundee/gdu, MIT), because gdu is already fast, parallel and well tested. Each platform's binary is its own npm package (win32, darwin and linux, each for x64 and arm64), listed as an optional dependency of the main package, so npm installs only the one that matches the machine. Biome and esbuild ship the same way.

## Considered Options

- **Postinstall download from GitHub releases**: rejected because install scripts are often turned off, and it breaks offline installs and installs behind company firewalls.
- **Our own Go binary that imports gdu as a library**: gives full control over the output format, but we would have to build, sign and maintain Go binaries ourselves. We'll revisit this only if gdu's JSON export proves to be a real limit.

## Consequences

The gdu licence and version must ship with each platform package. Updating gdu means republishing the platform packages.
