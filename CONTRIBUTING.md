# Contributing to AnyToAny

Thank you for considering a contribution. The goal is to make AnyToAny easier to use, more reliable, more accessible, and useful to more people.

## Ways to contribute

You can help without changing application code:

- Reproduce a bug and provide exact steps.
- Improve setup instructions, documentation, or examples.
- Test a conversion path and document the input/output details.
- Review the interface for keyboard, screen-reader, contrast, and responsive-layout issues.
- Suggest a focused feature or help triage existing issues.

Code contributions are welcome for bug fixes, UI/UX improvements, performance, conversion workflows, desktop support, and tests.

## Before you start

1. Search open and closed issues to avoid duplicating work.
2. For a large feature or architectural change, open a discussion or issue before investing time in implementation.
3. Be clear about the problem you are solving. A small, focused pull request is easier to review than a large collection of unrelated changes.
4. Do not include private files, personal data, credentials, API keys, or real user documents in issues, commits, screenshots, or test fixtures.

## Local development

Use a supported Node.js/npm version for the current `package.json` and lockfile.

```bash
git clone https://github.com/MrV3nomous/anytoany.git
cd REPO
npm install
npm run dev
```

To work on the Electron desktop app:

```bash
npm run desktop:dev
```

Before submitting a change, run:

```bash
npm run check
npm run typecheck
```

For a browser production build:

```bash
npm run build
```

For the Windows installer, use a Windows environment:

```bash
npm run desktop:dist
```

If a command fails because of your environment, include the exact command, Node.js/npm versions, operating system, and relevant error output in your pull request. Remove secrets and personal paths before sharing logs.

## Branches and commits

Create a descriptive branch from the default branch. Suggested names:

- `fix/short-description`
- `feat/short-description`
- `docs/short-description`
- `refactor/short-description`

Use clear commit messages, for example:

- `fix: allow separate output downloads`
- `feat: add conversion format`
- `docs: clarify Windows setup`

These prefixes are a convention, not a gate.

## Pull request checklist

A good pull request should:

- Explain the problem and why the change is useful.
- Link the related issue or discussion, if one exists.
- Keep the change focused and avoid unrelated formatting or refactoring.
- Include screenshots or a short recording for visible UI changes.
- Include test steps and the results of `npm run check` and `npm run typecheck`.
- Mention anything not tested, any known limitation, and any platform-specific behavior.
- Update documentation when behavior, setup, or supported formats change.
- Avoid committing `node_modules`, `dist`, `release`, `win-unpacked`, credentials, or generated files unless a maintainer explicitly requests them.

## Code and design expectations

- Preserve the existing project architecture and established patterns unless the pull request is specifically about changing them.
- Prefer accessible, keyboard-operable controls and clear focus states.
- Keep interfaces responsive and avoid unnecessary overlays, layout jumps, and blocking global busy states.
- Handle failures explicitly; do not silently discard user files or conversion errors.
- Do not claim a format or conversion path works until it has been tested with representative files.
- Keep dependencies purposeful and explain new runtime dependencies in the pull request.
- Do not add telemetry, analytics, network uploads, or other data collection without discussing the privacy implications in an issue first.

## Reporting conversion bugs

When reporting a conversion problem, include (where safe):

- AnyToAny version and whether it is the browser or desktop build.
- Operating system and version.
- Input format, desired output format, and approximate file size.
- The steps taken and the exact error message.
- Whether the same issue occurs with a small, non-sensitive sample file.

Never upload confidential or personal documents. A synthetic or public-domain sample is preferable.

## Review process

Maintainers may ask for changes, additional testing, or a smaller scope. Not every proposal can be accepted, but reviews should remain respectful and explain technical concerns. By submitting a pull request, you agree that your contribution will be distributed under the repository's MIT License.
