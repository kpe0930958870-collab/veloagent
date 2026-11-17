# Project instructions (VeloAgent)

Read `HANDOFF.md` in this folder first — it contains the full project description, architecture, file map, data locations, user preferences, known pitfalls and the pending task list.

- The owner communicates in Thai: reply in natural Thai, keep technical terms in English.
- Fix only what is broken; do not rewrite parts that already work. Explain before large changes.
- Never store secrets in this folder. Never force-kill VeloAgent; use `POST http://127.0.0.1:4790/api/app/quit`.
- Run `node --check` on every edited JS file.
