# Contributing to supaCMS

For a suspected security issue, follow [the private reporting process](SECURITY.md). For other problems, search existing issues and include a small reproduction using fictional content. Open a feature request before starting a large change so we can agree on the editorial workflow.

## Get a local project

Use Node.js 22.23.4+ (Node 24 recommended) and npm. In a fresh clone run `npm run preview`. This installs dependencies and starts Studio with disposable PostgreSQL data. Edit [the sample article](http://127.0.0.1:4312/#entry=story-1) and stop the server with Ctrl+C. Run `npm run studio` for subsequent sessions.

## Make and check a change

Work on a branch. Add a regression test or a short example that shows the expected behavior. Keep migrations additive and preserve the distinction between draft and published data.

- Run `npm run check`, `npm run format:check` and `npm run sdk:check`.
- For API changes run `npm run sdk:generate` and `npm run edge:build`. Review generated changes and run `npm run capabilities:check`.
- For Studio changes install Chromium with `npx playwright install chromium` and run `npm run studio:test`.
- For Fieldnotes, also run `npm ci --prefix examples/fieldnotes` and `npm run test:astro`. The integration test starts its own database.
- For packaging changes follow [the release guide](docs/RELEASING.md).

In the pull request, describe what a user can do differently, include the checks you ran, and call out migration or permission changes. Include screenshots for visible changes. Keep tokens, private preview URLs, local databases and real content out of commits and attachments. Contributions use the project's [MIT license](LICENSE).
