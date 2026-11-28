# AnyToAny community pack

This archive contains proposed repository documentation and GitHub configuration files.

1. Replace every occurrence of `MrV3nomous/anytoany` with the actual GitHub repository path.
2. Replace `Soumik Halder` in `LICENSE` with the correct copyright holder. Confirm that MIT is the licence you intend to use before publishing.
3. Review `SECURITY.md` and set up private vulnerability reporting plus a monitored contact route.
4. Review `.github/workflows/ci.yml` against the actual `package.json` scripts and lockfile before merging. It expects `npm ci`, `npm run check`, `npm run typecheck`, and `npm run build` to work on Windows with Node.js 22.
5. Merge the files to the repository's default branch, then complete the manual items in `PROJECT_MAINTENANCE.md`.

Do not overwrite existing project files blindly. Compare and merge any existing README, licence, workflows, issue templates, editor settings, or Git attributes first. This pack has not been run against the live repository, and the CI workflow has not been executed against the project's current code.
