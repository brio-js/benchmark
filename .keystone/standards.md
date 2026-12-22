# Engineering Standards

The standards of the engine apply here: [`.keystone/standards.md` of `brio-js/brio-js`](https://github.com/brio-js/brio-js/blob/main/.keystone/standards.md).
This file records only what matters most in this repository.

## 1. Version Control

- `main` holds what is in production; `develop` integrates finished work; work happens on branches merged into `develop` through
  pull requests, and `develop` is merged into `main` to deploy.
- Commit messages: `<type>(<scope>): <short summary>`, in English, imperative mood, no emojis. Types: `feat`, `fix`,
  `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`.
- No AI authorship: no `Co-Authored-By` trailers or "Generated with" lines in commits, PRs, issues or releases.

## 2. Code Conventions

- Strict TypeScript, without `any`, non-null assertions, double assertions or `@ts-ignore`. A single `as` for a value
  whose type the code cannot check says why next to it.
- Names from the engine's [glossary](https://github.com/brio-js/brio-js/blob/main/GLOSSARY.md). No emojis in code or documentation.
- Prettier with `.prettierrc` (4 spaces, width 100).

## 3. Testing

- Before pushing: `bun run build` (engine version check, type check, production build).

## 4. Documentation

- Module invariants live in stones; architecture decisions go to `docs/adr/` of `brio-js/brio-js`.
