# supaCMS · The editorial layer for Supabase

Use the CLI to try Studio or connect it to a Supabase project. Use Node 22.23.4 or newer with npm. This CLI is available from the current source tree and local package builds. It has not been published to npm.

## Start here

From a checkout, run `npm ci` once. If you received a CLI tarball, install it with `npm install ./supacms-1.1.1.tgz` in a project directory instead. Run both commands from that directory.

```sh
npx supacms init
npx supacms studio
```

Choose **Disposable Studio demo** to try editing without a Supabase account. Studio builds on first launch from source. The packaged CLI includes the built editor. Open the printed loopback address and stop the server with Ctrl+C. Use `npx supacms studio --demo` to open a disposable session without changing the active project.

For a persistent project, the wizard prints a plan and asks before applying it. Explicit target flags only plan unless you add `--apply`. The CLI keeps the active workspace under `~/.config/supacms/workspaces/` keyed by your working directory. Keep that folder private and use a different directory for each project.

## Local Supabase

Start a local Supabase stack with Docker and `supabase start`. Create a confirmed editor account with an email and password in Supabase Studio under **Authentication → Users**. Use its email below.

```sh
npx supacms init --local --admin-email editor@example.com --apply
npx supacms studio
```

Use `--workdir PATH` on init if the stack is in a different directory. Local mode discovers the CLI credentials and accepts only loopback services. Use a fresh stack. For existing supaCMS installations follow [manual deployment](DEPLOYMENT.md).

## An existing Supabase project

This path adds CMS objects to a project without installing Edge Functions or changing project-wide function secrets. Use a development project with a confirmed Auth user and a current backup. Hosted verification remains pending.

Create a private file outside your repository with mode 0600. Use the project's **Connect** dialog to find the direct connection or session pooler on port 5432. URL-encode the database password. The runtime uses verified TLS.

```dotenv
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
SUPABASE_SERVICE_ROLE_KEY=sb_secret_...
DATABASE_URL=postgresql://postgres.<ref>:<password>@<host>.pooler.supabase.com:5432/postgres
```

```sh
npx supacms init --existing --env "$HOME/my-project.env"
npx supacms init --existing --env "$HOME/my-project.env" --admin-email editor@example.com --apply
npx supacms studio
```

The installer checks the database identity and the reserved CMS names. It installs migrations, a restricted runtime role, a private `cms-assets` bucket and a CMS administrator grant for the selected Auth user. It does not import application tables or change their access policies. The workspace profile stores the generated runtime password and the settings file path. The owner password and service key stay in your settings file. Without `--env`, commands read `.env.supacms` and environment variables.

If setup is interrupted, keep the private recovery file printed by the CLI. Database migrations and grants share one transaction. Supabase Storage runs separately and can leave a private bucket after a failure. Check its contents and the migration table before retrying. If the database committed but saving the profile failed, the recovery file in the workspace directory contains the runtime credentials. Preserve it as `project.json` after checking its target and backing up the previous profile.

The local and existing options start the API, scheduler and Studio on loopback. Sign in with the confirmed account. Studio keeps the session in memory, so a reload requires signing in again. The project database and assets persist when Studio closes. Scheduled publishing needs a running process. See [deployment](DEPLOYMENT.md) for an always-on API or worker.

## Dedicated Free project

Read the [Free setup guide](HOSTED.md) first. Supply a short-lived Supabase access token locally. Use `--schedule` for the Vault-backed worker. Create and confirm your Auth user in the new project before granting Studio access.

```sh
npx supacms init --free --org YOUR_SLUG --schedule --apply
npx supacms init --free --org YOUR_SLUG --admin-email editor@example.com --apply
npx supacms studio
```

For a separately deployed API, `npx supacms studio --env PATH` accepts a file with `CMS_URL`, `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. It starts Studio only. No bootstrap token, service key or database password is needed for this option.
