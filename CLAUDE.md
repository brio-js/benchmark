# Brio Bench: instructions for AI coding agents

## Authorship (mandatory)

- Never add Claude (or any AI) as author, co-author, or collaborator: no `Co-Authored-By: Claude ...` trailer in
  commits, no "Generated with Claude Code" line or session link in PR descriptions, issues, comments, or releases.
- Commits and pushes use the maintainer's local git identity; GitHub operations use the maintainer's own `gh` login.
- `.claude/settings.json` disables attribution; keep it that way.

## Conventions

- Commit messages: `<type>(<scope>): summary` in English, without emojis. Pull requests and all new project text are
  written in English too.
- Work follows `branch -> develop -> main`. Merging into `main` deploys to production.
- Before pushing: `bun run build` (engine version check, type check, production build).
- A change that also needs a change in the engine uses the same branch name in `brio-js/brio-js`: its downstream check
  tests both sides together.

## Setup limitations

When the environment has a limitation or pending setup (a missing runtime, dependency, credential or permission), tell
the user what is missing and what it blocks. Do not rewrite the project structure, scripts or tooling to work around it.

## Keystone

This project uses Keystone for architectural context. Before planning or changing code, read `.keystone/protocol.md`
and follow it. The engine's architecture, decisions (`docs/adr/`) and plans (`docs/plans/`) live in `brio-js/brio-js`.
