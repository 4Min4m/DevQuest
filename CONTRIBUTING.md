# Contributing to Opsipelago

Thank you for helping. Opsipelago is a small project run by one person, so the most useful contributions are the
easiest to make.

## The quickest ways to help

- **Report a mistake.** Use the **Report a mistake** link under a mission or at the bottom of any page. It fills in
  the lesson, the mission and the app version for you, and it adds the commands you typed only if you tick the box.
- **Suggest a lesson** with the link at the bottom of the page.
- **Report a bug** with the bug form under [Issues](../../issues/new/choose).

Please don't open an issue for a security problem: see [SECURITY.md](SECURITY.md).

## Licensing of contributions

Opsipelago is source-available. By contributing, you agree that your contribution is licensed under the project's
licences, the same terms everyone else receives:

- **code** (everything outside `src/content/`) under the Functional Source License, Version 1.1, MIT Future License
  ([`LICENSE`](LICENSE));
- **learning content** (`src/content/`) under Creative Commons Attribution-NonCommercial-ShareAlike 4.0
  ([`LICENSE-CONTENT.md`](LICENSE-CONTENT.md)).

Only contribute work you have the right to license this way. Don't paste text from official documentation, books,
courses or real exams: write it in your own words and link the source under **Further reading**.

## Before you open a pull request

Open an issue first for anything larger than a fix, so we can agree on the approach before you spend time on it.

1. Read [CLAUDE.md](CLAUDE.md) (architecture, content format, fidelity rules) and, for lessons,
   [docs/TUTORIAL.md §10](docs/TUTORIAL.md).
2. Keep the layers apart: the simulated world in `src/sim/`, the mission engine in `src/game/`, content as YAML in
   `src/content/`, and drawing only in `src/ui/`.
3. Match the real tools: output, error messages and exit codes as the real program prints them. A command or flag
   you don't simulate must say so (`opsipelago: ... not simulated`).
4. Add tests: every command with its error paths, and every mission with a reference solution that passes within
   `par`.
5. Never write a realistic-looking secret into the repository. Missions use the placeholders in
   `src/content/index.ts` (`FAKE_SECRETS`).
6. Run the checks:

   ```bash
   npm run typecheck
   ```

   ```bash
   npm test
   ```

   ```bash
   npm run e2e
   ```

   After changing commands or content, regenerate what is generated from them (the tests say which):

   ```bash
   npm run catalog
   ```

   ```bash
   npm run readme
   ```

   After writing lesson text, run the similarity check (it clones the official docs repositories, so it needs
   internet):

   ```bash
   npm run similarity -- --fetch
   ```

7. Keep the honesty rules: everything simulated is labelled as simulated, no vendor or certification logos,
   practice exams are "exam-style practice", and an achievement is never called a certification.
8. No new runtime network requests, trackers, paid services or AI calls in the app.

AI-assisted contributions are welcome if you have read, run and understood every line you submit.

## Code of Conduct

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
