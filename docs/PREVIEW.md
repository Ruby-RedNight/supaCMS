# Self-hosted developer preview

The 1.1.1 preview is for people evaluating Studio, the API, the SDK and MCP with their own isolated data. Start with [the disposable project](STUDIO.md). The [capability map](CAPABILITIES.md) describes current boundaries.

## Before changing the audience

1. Review the exact Git history, author metadata and repository settings. Scan all refs and the unpacked release for secrets. Review ignored and untracked files separately. Make sure any historical release assets and workflow logs are suitable for public access.
2. Follow [the release procedure](RELEASING.md) on the intended commit. Check CI on that commit. Verify the source, SDK, MCP, agent kit and OpenAPI against the manifest and checksums. Keep old releases immutable.
3. Confirm the reporting mailbox in [SECURITY.md](../SECURITY.md) is monitored. Enable GitHub private vulnerability reporting when the repository becomes public. Check both issue templates and the private reporting link as an external visitor.
4. Publish a developer preview release with the seven matching files. Verify anonymous download and the README walkthrough in a fresh directory.
5. Serve the showcase in sample mode. Check documentation, the isolated browser example, source downloads and the API reference without a tunnel. Keep Studio's automatic editor identity and the Astro workshop on loopback.

## Separate production acceptance

Production hosting needs independent verification of grants, login and revocation, private asset access, concurrent edits, scheduled jobs, webhook delivery, monitoring, load and restore from backups. Review [deployment](DEPLOYMENT.md) and the [hosted acceptance matrix](LAUNCH.md#hosted-acceptance-matrix). Passing local tests does not establish hosted reliability.
