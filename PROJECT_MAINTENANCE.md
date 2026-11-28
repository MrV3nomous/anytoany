# Repository setup and project maintenance

This guide is for the repository owner and maintainers. Complete the items before announcing the repository widely.

## 1. Replace project placeholders

Search the repository for `MrV3nomous/anytoany` and replace it with the real GitHub path, for example `your-account/anytoany`.

Also:

- Replace the copyright-holder placeholder in `LICENSE` with the correct person or organization.
- Add the real deployed website URL to the README when it is live.
- Add a private security contact to the repository's About section.
- Add current screenshots and a verified format-support matrix once those details have been tested.

## 2. Repository visibility and About panel

In **Settings → General**, make the repository public when the source, history, assets, and configuration have been reviewed for secrets and material that should not be published.

Set the repository description to:

> Open-source file conversion for the web and desktop. Choose individual or batch outputs in one workspace.

Suggested topics (use only those that accurately describe the shipped project):

`file-converter`, `file-conversion`, `electron`, `vite`, `react`, `typescript`, `open-source`, `desktop-app`, `web-app`, `batch-processing`

Add the real website URL to the About panel when available. Upload a distinctive social preview image so shared repository links are recognizable.

## 3. Enable collaboration features

Under the repository's **Settings → General → Features**:

- Enable **Issues**.
- Enable **Discussions** for questions, ideas, and community conversation.
- Enable **Projects** if you intend to maintain a public roadmap.
- Keep the Wiki disabled initially; use version-controlled Markdown files for documentation until a separate wiki is useful.

Create these Discussion categories:

- Announcements — maintainer-only posts.
- Q&A — setup and usage questions.
- Ideas — early feature exploration.
- Show and tell — workflows, integrations, and community projects.

Pin a welcome post explaining where to ask questions, report bugs, and propose contributions.

## 4. Protect the default branch

In **Settings → Rules → Rulesets** (or branch protection settings), create a ruleset for the default branch:

- Require pull requests before merging.
- Require the CI workflow to pass after it has run reliably.
- Require conversation resolution.
- Block force pushes and branch deletion.
- Consider requiring one approving review once there are additional maintainers.

For a solo-maintainer project, avoid a required approval rule that only the owner can satisfy; it can accidentally block your own contributions. Start with pull requests and CI, then strengthen rules as the team grows.

## 5. Security and dependency hygiene

- Enable Dependabot alerts and security updates.
- Enable secret scanning and push protection where available.
- Enable private vulnerability reporting and keep its contact route monitored.
- Review dependency update pull requests rather than merging blindly.
- Never commit `.env` files, tokens, signing certificates, keystores, private keys, or user documents.

## 6. Labels to create

Recommended labels:

- `good first issue` — approachable, well-scoped tasks.
- `help wanted` — tasks where outside contributions are welcome.
- `bug` — confirmed or reported defects.
- `enhancement` — feature improvements.
- `documentation` — docs and examples.
- `accessibility` — accessibility improvements.
- `conversion-format` — format or codec support work.
- `ui/ux` — interface and interaction work.
- `desktop` — Electron or installer work.
- `web` — browser build work.
- `needs-reproduction` — more evidence is needed.
- `needs-triage` — maintainer review is needed.

Do not label an issue `good first issue` until the expected change, relevant files, and acceptance criteria are clear enough for a newcomer.

## 7. Releases

- Use version tags such as `v0.9.4` and write release notes describing user-visible changes.
- Attach the Windows installer to the matching GitHub Release.
- Keep generated `release`, `dist`, and unpacked application output out of the source repository.
- Mark early builds as pre-releases until the project is ready for a stable 1.0 release.
- Include checksums for downloadable installers when the release process is established.

See `RELEASE_CHECKLIST.md`.

## 8. Make the project discoverable

- Keep the README's first paragraph clear about what AnyToAny does and who it helps.
- Add real screenshots, a short demo, installation steps, and a tested format-support matrix.
- Publish concise release notes for every release.
- Keep `good first issue` and `help wanted` tasks current.
- Reply to issues and discussions kindly, even when the answer is that a feature is not planned.
- Share meaningful releases and technical write-ups in relevant communities without spam or misleading claims.
- Invite contributors to help with documentation, testing, accessibility, and triage—not only code.

These practices improve the project's clarity and chances of being discovered; they cannot guarantee traffic, stars, or adoption.

## 9. Community profile

After merging these files, visit:

`https://github.com/MrV3nomous/anytoany/community`

Review GitHub's Community Standards checklist and fill any gaps that apply. Revisit it as the project grows.
