# Defensive checks

Before committing, review the files you intended to stage. From the repository root, run:

```sh
node scripts/privacy-check.mjs
```

This reads **the entire Git index**, including previously tracked files and partial staging; it does not read unstaged copies, earlier commits, or the contents of linked paths. It works with Node 22.13+ and Git, including an initial commit. No dependencies, network, or hook installation are needed. Exit codes: `0` clean, `1` findings, `2` incomplete or configuration error. From a private terminal only, run `node scripts/privacy-check.mjs --show-paths` to also show JSON-escaped relative paths. Never paste these paths or any raw scanner output into a PR, CI log, issue, or chat. Optionally call the default command from a locally managed pre-commit hook; nothing installs itself.

For an additional secret scan of the exact staged bytes, use a checksum-verified [Gitleaks 8.28.0 release](https://github.com/gitleaks/gitleaks/releases/tag/v8.28.0) executable:

```sh
node scripts/privacy-check.mjs --gitleaks /absolute/path/to/gitleaks
```

This mode runs only after the privacy check passes, briefly copies staged file bytes into a private temporary directory, suppresses all scanner output, and removes the directory. Use a trusted local checkout and machine; it does not scan prior commits. The Windows x64 release ZIP SHA-256 is `da6458e8864af553807de1c46a7a8eac0880bd6b99ba56288e87e86a45af884f`.

The check catches common sensitive filenames, runtime directories, databases, backups, archives, roster exports/rows, private keys, populated credential or identity fields in the environment template, and unreviewed binaries. This is heuristic: it does not identify all student data, check application authorization, do OCR, inspect metadata, or replace human review. Keep real student data and runtime state entirely outside Git.

## Review an image exception

The tracked `.github/security/privacy-allowlist.json` starts empty. Only add an entry for a public raster asset in `docs/` or `web/public/` after a reviewer has verified **the exact pixels and metadata** contain no student identities, real campus cards, private screens/attachments, credentials, or other non-public material. Prefer newly generated synthetic assets and remove unnecessary metadata. Each entry must have an exact relative `path`, lowercase `sha256` of the staged bytes, and a non-sensitive `reason` describing the synthetic/public provenance. An approved path does not approve future changes: a byte change or rename fails until separately reviewed. No wildcards, directory exceptions, binary archives, or exceptions to the sensitive-path rules. Have repository maintainers review changes to the allowlist, the workflow, and scanner code/rules under protected-branch rules. Do not edit the allowlist to suppress a real finding.

Hash the staged blob (not the unstaged file) with Git Bash or Bash. After privately confirming the staged bytes are the intended asset, run:

```bash
set -o pipefail
 git cat-file blob ':docs/example.png' | sha256sum
```

## GitHub checks

The read-only workflow runs on pull requests, pushes, and manual dispatches. It runs the tracked-tree privacy check, `npm audit` for all workspace dependencies (including development dependencies; gates high/critical), local Semgrep rules for selected JavaScript/TypeScript risks, and Gitleaks against the tracked snapshot plus the event's commit range. Gitleaks scans the reachable history of the checked-out commit when a usable base is absent (e.g. a new branch or manual run). CI emits only generic outcomes; no reports, annotations, or artifacts contain private data. The npm audit sends the dependency graph to the public npm registry, not application source or runtime files. No scanner changes tracked files, installs project dependencies, auto-fixes, commits, rewrites history, or pushes.

Treat a failed scan as a stop signal. Re-run privately against a trusted local checkout with the same versions and flags in the workflow; do not publish raw diagnostics. If a genuine credential might have been shared, revoke or rotate it first. If personal data might have been shared, restrict access and follow the appropriate privacy incident procedure. Removing a file does not remove prior copies from Git history. A PR can modify its own workflow/checker; require trusted review of those files as well as green checks, and do not treat CI as a pre-publication control.

Test the staged-tree checker with `node --test scripts/privacy-check.test.mjs`. The tests stage synthetic fixtures inside temporary repositories, not this workspace.
