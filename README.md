# AnyToAny

**An open-source file conversion app for the browser, desktop, and command line.**

AnyToAny brings file conversion into one workspace. Convert individual files or batches, choose outputs for specific files or entire groups, and download finished results without juggling a different utility for every format.

> **Project status: pre-1.0.** AnyToAny is under active development. The browser app is available, while desktop packaging remains an early preview. Supported formats, browser compatibility, and packaging may change between releases.

## Get AnyToAny

- **Browser app:** [Open AnyToAny](https://anytoany-pi.vercel.app/)
- **Source code and releases:** [GitHub repository](https://github.com/MrV3nomous/anytoany)
- **Latest downloads:** [GitHub Releases](https://github.com/MrV3nomous/anytoany/releases)
- **Report a bug:** [Open a bug report](https://github.com/MrV3nomous/anytoany/issues/new?template=bug_report.yml)
- **Ask a question or discuss an idea:** [GitHub Discussions](https://github.com/MrV3nomous/anytoany/discussions)

**Windows installer:** A public installer is coming soon and will be published through [GitHub Releases](https://github.com/MrV3nomous/anytoany/releases). The current Windows build is unsigned, so Windows may display a security warning.

## What AnyToAny offers

- A unified interface for converting files across supported formats.
- Individual output choices for files in a batch.
- Group-level output selection where applicable.
- Individual access to converted files, with batch collection where supported.
- Browser and Electron desktop experiences built from a shared codebase.
- A command-line interface for command-line workflows.

The exact set of supported input and output formats depends on the current version, environment, and conversion engine available for each format. Not every format combination is supported. Check the available options in the app before relying on a particular conversion.

## Screenshots and demo

Screenshots and a short demonstration will be added as the public release is prepared. Contributions of clear, current screenshots are welcome.

## Development setup

### Prerequisites

- Git
- Node.js `>=22.12.0`
- npm `>=10.8.0`
- Windows is recommended for testing the current Windows desktop packaging workflow.

### Clone the repository and install dependencies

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

### Run the CLI

```bash
npm run convert -- --help
```

### Validate changes

```bash
npm run check
npm run typecheck
npm test
```

### Build the browser app

```bash
npm run build
```

### Create the Windows installer

Run this on Windows:

```bash
npm run desktop:dist
```

The installer is written to the `release` directory. The exact filename includes the current version and architecture. Distribute generated installers through GitHub Releases; do not commit generated installers, unpacked application folders, or build output to the source repository.

> These commands reflect the project's current npm scripts. Check `package.json` before changing scripts or CI configuration.

## Contributing

Contributions are welcome—from bug reports and documentation improvements to UI/UX work, format support, performance, testing, and accessibility.

1. Read [CONTRIBUTING.md](CONTRIBUTING.md) before making a change.
2. Search existing issues and discussions before opening a new one.
3. For substantial changes, open an issue or discussion first so the approach can be agreed on.
4. Make a focused branch and submit a pull request with a clear explanation and test notes.

Good first contributions will be tagged with **`good first issue`**. You do not need to be an expert in the entire codebase to help: documentation, reproduction steps, accessibility feedback, and focused fixes are valuable contributions.

## Community and policies

- [Contributing guide](CONTRIBUTING.md)
- [Code of conduct](CODE_OF_CONDUCT.md)
- [Support](SUPPORT.md)
- [Security policy](SECURITY.md)
- [Privacy policy](PRIVACY.md)
- [Accessibility](ACCESSIBILITY.md)
- [Project maintenance and repository setup](PROJECT_MAINTENANCE.md)

Please be respectful, specific, and constructive. We want AnyToAny to be useful to people with different devices, abilities, and levels of technical experience.

## License

The original AnyToAny source code is licensed under the [MIT License](LICENSE).

Copyright (c) 2026 Soumik Halder.

Third-party dependencies and bundled components retain their respective licences. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [licenses/THIRD_PARTY_SOURCES.md](licenses/THIRD_PARTY_SOURCES.md).

## A note on project maturity

AnyToAny is actively evolving. Please check the latest release notes before relying on it for important or irreplaceable files. Keep backups of original files and verify converted outputs before deleting source files.
