# Security policy

Please report suspected vulnerabilities through [GitHub private vulnerability reporting](https://github.com/Ruby-RedNight/supaCMS/security/advisories/new) or email [ruby@rednight.llc](mailto:ruby@rednight.llc). Use email if GitHub reporting is unavailable. Keep security details out of public issues and pull requests.

Include the affected version or commit, runtime (Node or Edge), expected and observed behavior, and a minimal example using disposable records. Explain which permissions were granted and what data was affected. Remove credentials, cookies, preview links, personal information and real customer content. Never send a database dump.

Maintainers will review reports privately, confirm the impact, and coordinate fixes and disclosure with the reporter. Please test only systems you own or have permission to assess.

## Preview scope

The latest 1.1.x developer preview is the maintenance target. Older releases have no guaranteed backports. Hosted production operation is still being evaluated.

Use a separate project for testing. Studio's demo and the Fieldnotes workshop supply local credentials automatically. Keep them on loopback. For deployment guidance, see [the runtime and storage requirements](docs/DEPLOYMENT.md).
