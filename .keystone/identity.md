# Identity

## 1. Purpose

Brio Bench (<https://bm.briojs.gregorium.com>) measures BrioJS in the visitor's browser: complete scenes built from openly licensed
game assets, stepped identically on every machine, with every result exported as JSON. It answers how real scenes run on
real devices, which the synthetic scenes of `benchmarks/run.mjs` in `brio-js/brio-js` cannot.

## 2. Project Type

Website: a static Vite build, deployed by Vercel.

## 3. Audience and Maintainers

- **Users**: people who compare devices, engine versions or engines; the maintainers, who check performance work on real GPUs.
- **Maintainers**: Gustavo L. Gregorio (`glgreg`) and Lucas Bigliardi Vicente.
- **Review**: pull requests into `develop` and `main` on `github.com/brio-js/benchmark`, gated by CI.

## 4. Lifecycle Stage

Active development. Split from `brio-js/brio-js` on 2026-12-22 with its history (ADR 0009 there).
