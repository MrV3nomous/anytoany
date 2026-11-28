# AnyToAny

**A flexible, open-source file conversion app for the web and desktop.**

AnyToAny brings file conversion into one workspace. Choose outputs for individual files or groups, convert multiple files, and collect finished results without having to juggle a different utility for every format.

> **Project status: pre-1.0.** AnyToAny is under active development. Features, supported formats, and the desktop packaging experience may change between releases. The current Windows build is an early preview. Supported formats and desktop packaging may vary between environments.

## Get AnyToAny

- **Latest downloads:** [GitHub Releases](https://github.com/MrV3nomous/anytoany/releases)
- **Browser version:** Coming soon.
- **Report a bug:** [Open a bug report](https://github.com/MrV3nomous/anytoany/issues/new?template=bug_report.yml)
- **Ask a question / discuss an idea:** [GitHub Discussions](https://github.com/MrV3nomous/anytoany/discussions)

**Windows installer:** Coming soon. The first installer will be published on [GitHub Releases](https://github.com/MrV3nomous/anytoany/releases). The current build is unsigned, so Windows may display a security warning.



## What it aims to offer

- A unified interface for converting files across supported formats.
- Individual output choices for files in a batch.
- Group-level output selection where applicable.
- Access to converted files individually, as well as batch collection where supported.
- A shared codebase for the browser experience and the Electron desktop application.

The exact set of supported input/output formats depends on the current version and the conversion engine available for each format. We are building a verified format-support matrix; please do not assume that every pair of formats is supported yet.

## Screenshots and demo

Screenshots and a short demonstration will be added here as the public release is prepared. Contributions of clear, current screenshots are welcome.

## Development setup

### Prerequisites

- Git
- Node.js and npm versions compatible with this repository's `package.json` and lockfile
- Windows is recommended for testing the current Windows desktop packaging workflow

### Install dependencies

```bash
git clone https://github.com/MrV3nomous/anytoany.git
cd anytoany
npm ci
```

### Run the browser app

```bash
npm run dev
```

### Run the Electron desktop app

```bash
npm run desktop:dev
```

### Validate changes

```bash
npm run check
npm run typecheck
npm test
```

### Build

```bash
npm run build
```

### Create the Windows installer

Run this on Windows:

```bash
npm run desktop:dist
```

The installer is written to the `release` directory. The exact filename includes the current version and architecture. Distribute the generated installer through GitHub Releases; do not commit generated installers, unpacked application folders, or build output to the source repository.

> These commands reflect the project's current npm scripts. Check `package.json` before changing scripts or CI configuration.

## Contributing

Contributions are welcome—from bug reports and documentation improvements to UI/UX work, format support, performance, testing, and accessibility.

1. Read [CONTRIBUTING.md](CONTRIBUTING.md) before making a change.
2. Search existing issues and discussions before opening a new one.
3. For substantial changes, open an issue or discussion first so the approach can be agreed on.
4. Make a focused branch and submit a pull request with a clear explanation and test notes.

Good first contributions will be tagged with **`good first issue`**. You do not need to be an expert in the entire codebase to help: documentation, reproduction steps, accessibility feedback, and focused fixes are valuable contributions.

## Community

- [Contributing guide](CONTRIBUTING.md)
- [Code of conduct](CODE_OF_CONDUCT.md)
- [Support](SUPPORT.md)
- [Security policy](SECURITY.md)
- [Accessibility](ACCESSIBILITY.md)
- [Project maintenance and repository setup](PROJECT_MAINTENANCE.md)

Please be respectful, specific, and constructive. We want AnyToAny to be useful to people with different devices, abilities, and levels of technical experience.

## License

The original AnyToAny source code is licensed under the [MIT License](LICENSE).

Copyright (c) 2026 Soumik Halder.

Third-party dependencies and bundled components retain their respective licences. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## A note on project maturity

This project is actively evolving. Please check the latest release notes before relying on AnyToAny for important or irreplaceable files. Keep backups of originals and verify converted outputs before deleting source files.
