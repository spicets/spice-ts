# Releasing

Releases are driven by [Changesets](https://github.com/changesets/changesets) and `.github/workflows/release.yml`.

1. Every user-facing PR adds a changeset (`pnpm changeset`). Pushes to `main` do **not** run the Release workflow.
2. After the biweekly release gate, obtain Mattia's explicit GO before dispatching. Verify that pending changesets exist: with pending changesets, the dispatch opens or updates the **"chore(release): version packages"** PR. **Without pending changesets, this same dispatch may publish to npm and create tags instead.**
3. Only Mattia may merge the version PR. Merging it does **not** trigger publication. After the merge, Mattia must explicitly authorize publication before a second manual dispatch on `main`; this run publishes the bumped packages to npm and creates git tags.

For each authorized dispatch, run `gh workflow run release.yml -R spicets/spice-ts --ref main`. Neither dispatch is automatic. Do not merge the version PR, publish packages, create tags or releases, or run a dispatch that could publish without Mattia's explicit authorization.

## npm authentication: trusted publishing

The workflow publishes with **npm trusted publishing (OIDC)**. There is no npm token in the repo: GitHub Actions proves its identity to npm (`id-token: write`), and npm adds provenance automatically. Requirements: Node >= 22.14 and npm >= 11.5.1, both handled in the workflow.

Each published package must have a trusted publisher configured on npmjs.com (package → Settings → Trusted publisher → GitHub Actions):

| Field | Value |
|---|---|
| Organization or user | `mfiumara` |
| Repository | `spice-ts` |
| Workflow filename | `release.yml` |
| Environment | (empty) |

Packages: `@spice-ts/core`, `@spice-ts/mcp`, `@spice-ts/ui`, `@spice-ts/circuit-json`.

A **new** package can't get a trusted publisher before it exists on npm. Publish its first version once by hand (`npm login`, then `pnpm changeset publish` on a clean checkout of the release commit, then push the tags), then configure the trusted publisher.

Long-lived publish tokens no longer work: since npm's 2026 change, even 2FA-bypass tokens can only stage a publish (`E_STAGE_REQUIRED`).

## After a release

- Check every package on npm: `npm view @spice-ts/<pkg> version`.
- Create the GitHub Release from `docs/releases/<version>.md`.
- Run `benchmarks/release/then-vs-now.ts` against the previous npm version for the release notes.
- After the release containing `@spice-ts/core/protocol`, Mattia runs `npm deprecate @spice-ts/protocol "moved to @spice-ts/core/protocol"` with npm 2FA. Leave the already published `@spice-ts/protocol@0.3.0` available; do not unpublish it.
