# Release checklist

Use this checklist for each public release.

## Before building

- [ ] Confirm the intended version in `package.json`.
- [ ] Review `git status`; do not include local files, secrets, credentials, or user documents.
- [ ] Run `npm run check`.
- [ ] Run `npm run typecheck`.
- [ ] Build the browser version with `npm run build`.
- [ ] Test the important conversion workflows with non-sensitive sample files.
- [ ] Test the desktop app on a clean or representative Windows environment.
- [ ] Review the README and known limitations.

## Windows installer

- [ ] Run `npm run desktop:dist` on Windows.
- [ ] Confirm the installer exists in `release` and its version/architecture are correct.
- [ ] Install it on a machine or Windows account that does not have the development environment.
- [ ] Launch AnyToAny and test core workflows.
- [ ] Test uninstall and, where practical, reinstall/upgrade behavior.
- [ ] Generate and record a SHA-256 checksum for the installer.

Example PowerShell checksum command:

```powershell
Get-FileHash .\release\AnyToAny-<version>-x64.exe -Algorithm SHA256
```

## GitHub Release

- [ ] Create and push a version tag, for example `v0.9.4`.
- [ ] Create a GitHub Release for that tag.
- [ ] Use clear release notes: highlights, fixes, known issues, and upgrade notes.
- [ ] Attach the installer and publish its SHA-256 checksum in the release notes or as a checksum file.
- [ ] Mark the release as a pre-release until the project is ready for stable 1.0.
- [ ] Verify that the download works while signed out of GitHub.

## After release

- [ ] Update the README's current-version information if shown.
- [ ] Confirm the website's download link points to the intended release.
- [ ] Announce the release in GitHub Discussions.
- [ ] Monitor issues and feedback for regressions.
