# Deploy and upgrade a Cloudflare Worker

[简体中文](../worker.md)

The Worker serves the same library, management interface and WebDAV over HTTPS. Deploy in your browser or use the Worker release archive.

## Deploy in your browser

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/shengyusi-SYS/musicfs)

1. Connect GitHub and Cloudflare to create your repository copy, Worker and D1 database.
2. Choose and save `ADMIN_TOKEN` for management and `DAV_USERNAME` / `DAV_PASSWORD` for players. [Create an API token](https://dash.cloudflare.com/profile/api-tokens/) in Cloudflare with **Account → Workers Scripts → Edit** permission for this account. Paste it into `CF_API_TOKEN` to let the Worker install, update and remove plugins.
3. Keep `/` as the root directory, `bun run build` as the build command and `bun run deploy` as the deploy command. Turn off **Preview builds**: the default `npx wrangler preview` bypasses MusicFS module assembly and database migrations. After deployment, follow [Access and credentials](#access-and-credentials) below.

**Why are there two API tokens?** `CF_API_TOKEN` is stored in the Worker so MusicFS can publish plugin code when you install, update or remove a plugin. It is neither your MusicFS password nor a music-provider token. **Advanced settings → API token** authorizes Cloudflare Builds to deploy the project and apply D1 migrations. Select a build token created for this project instead of reusing another project's token; it does not automatically populate `CF_API_TOKEN`.

**Why Bun?** Bun runs the cloud build and deployment scripts; the deployed service runs on Cloudflare Workers. The build environment supports Bun and the repository pins its version through `packageManager`. You do not need to install it on your computer. [Cloudflare build environment](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/)

The deployment tool fills in the account ID and Worker name and applies database migrations. The first deployment replaces placeholder code in the target Worker; later deployments preserve installed MusicFS plugins. Sign in to your music providers inside MusicFS afterward. [Official deployment flow](https://developers.cloudflare.com/workers/platform/deploy-buttons/)

Future repository updates use the same deploy command, retaining D1, credentials and the exact plugins installed through management while replacing the core and WebUI. Let any plugin install or removal finish before updating. For source deployments, `bun run deploy --dry-run` assembles and checks the files without applying migrations or deploying.

## Update in your browser

In the GitHub repository connected to Cloudflare, open **Actions → 更新 MusicFS / Update MusicFS → Run workflow**. Keep `latest` for the latest stable release, or enter a published version such as `v0.1.1`. Run it from the repository's default branch.

1. Wait for the checks, then select **Review and merge** in the run summary.
2. Read the release notes and select **Merge pull request → Confirm merge**.
3. Open **Cloudflare → your Worker → Deployments** to check the deployment result. Reopen MusicFS after it succeeds; merging and deploying are separate steps.

No update request is created when you already have that version or a newer one. The workflow does not downgrade or follow development branches. Prereleases require an explicit published version. Repeated runs update the same pending pull request.

The update replaces application source and removes obsolete source files while retaining your Worker name, account, database IDs, custom domains, variables and deployment settings. Entrypoints, module rules and migration paths advance with the application. The existing deployment process retains D1 data, Worker Secrets and installed plugins. Repository workflows and local environment files are left in place. If you modified application code, review the diff before merging.

### Add the updater to an existing deployment

Add one file to your deployment repository. No new cloud resources or API token are needed:

1. Open the official [update workflow file](https://github.com/shengyusi-SYS/musicfs/blob/main/.github/workflows/update-musicfs.yml) and select **Copy raw file**.
2. In the GitHub repository connected to Cloudflare, select **Add file → Create new file**. Name it `.github/workflows/update-musicfs.yml`, paste the contents and commit to the default branch. If it already exists, edit and replace it.
3. Under **Settings → Actions → General → Workflow permissions**, enable **Allow GitHub Actions to create and approve pull requests** and save. Organization repositories may need an administrator to enable this. New deployments also need this setting enabled once.
4. Return to **Actions** and follow the update steps above. The workflow obtains the updater from the selected release; the old repository does not need an updater script. Update targets are releases `0.1.1` and later.

Adding the workflow may trigger a Cloudflare build of the old code. Continue with the update button; you do not need another Worker. Keep Cloudflare **Preview builds** off so the update request runs local build checks and deployment happens after merging.

### If an update fails

- **Update checks fail:** your running service is unchanged. Read the failed Actions step, resolve the issue and run again. If pull request creation fails, check the permission setting above.
- **Deployment fails after merging:** inspect the Cloudflare build log, fix the cause and retry that build. Keep the existing database and Worker. Database migrations may already have run; a failed deployment does not mean every change was rolled back.
- **No automatic build:** under Cloudflare **Settings → Builds**, check that the connected branch is your repository's default branch and automatic production deployments are enabled.

<a id="first-deployment"></a>

## Deploy a release archive

Prepare a Cloudflare account, Bun and Wrangler, then extract the Worker release. To generate the directory from source, run `bun run build` and `bun run build:worker`.

In the extracted Worker directory:

```sh
bunx wrangler@4.119.0 login
bunx wrangler@4.119.0 d1 create musicfs
```

Edit `wrangler.jsonc`: fill in `database_id` and `CF_ACCOUNT_ID`, and make `CF_WORKER_NAME` match the top-level `name`. Keep the supplied module rules, ASSETS binding, compatibility settings and migrations directory.

Create a JSON file outside the release directory:

```json
{
  "ADMIN_TOKEN": "your-management-token",
  "DAV_USERNAME": "musicfs",
  "DAV_PASSWORD": "your-reader-password",
  "CF_API_TOKEN": "your-worker-publishing-token"
}
```

The first three values provide initial management access and reader credentials. `CF_API_TOKEN` lets the running Worker publish plugin installs, updates and removals. [Create an API token](https://dash.cloudflare.com/profile/api-tokens/) with **Account → Workers Scripts → Edit** permission for the target account. Wrangler login authorizes your local deployment; it does not supply this runtime credential.

Apply all bundled migrations, then deploy:

```sh
bunx wrangler@4.119.0 d1 migrations apply musicfs --remote
bunx wrangler@4.119.0 deploy --secrets-file /absolute/path/to/musicfs-secrets.json
```

## Access and credentials

Open the HTTPS URL in the deployment result, or select your Worker in the Cloudflare dashboard and open its `workers.dev` domain, such as `https://musicfs.your-subdomain.workers.dev/`. Bookmark this address for later visits. Phones can open it directly too.

1. On the first visit, enter the `ADMIN_TOKEN` you chose during deployment and select **Connect**. There is no shared default token.
2. Optionally create a username and password in **Settings → Login account**. Use them for future visits with **Remember me**. `ADMIN_TOKEN` remains available for account recovery.
3. In **Library**, choose **Install plugin** to import a source plugin.
   - For a browser deployment, choose **Download URL**. Replace `your-domain` with your Worker's domain in one of these links, paste it and click **Continue**.
     - NetEase Cloud Music `https://your-domain/plugin-packages/org.musicfs.netease.zip`
     - QQ Music `https://your-domain/plugin-packages/org.musicfs.qq.zip`
   - For a Worker release archive, choose **Local file** and drop in a plugin ZIP from its `plugin-packages/` directory.
4. Select **Install and add source**, choose the audio quality and click **Add & sign in**. Follow the provider's sign-in steps. [Browse and arrange music](user-guide.md#browse-and-arrange)
5. Click **Connect a player**. Under **WebDAV players**, choose **Scan to import**, or select **Show credentials** and copy the URL, username and password. The player address ends in `/dav/`, for example `https://musicfs.your-subdomain.workers.dev/dav/`.

Cloud hosting uses separate paths on the same HTTPS domain for management and WebDAV, each with its own credentials. Desktop LAN switches and local port settings are not needed.

| Credential | Used for | Set or change it |
|---|---|---|
| `ADMIN_TOKEN` | First management login and account recovery | Choose it during deployment and save it in your password manager; change it in the Worker's Secrets |
| Management username and password | Everyday management login | Create or change them in **Settings → Login account**; stored in D1 |
| `DAV_USERNAME`, `DAV_PASSWORD` | Players and remote mounts reading music | Set the initial values during deployment; later use **Show credentials → Edit credentials**. Values saved in D1 take precedence |
| `CF_API_TOKEN` | Background plugin publishing | Create it in Cloudflare and store or replace it in Worker Secrets; do not enter it into MusicFS login or player fields |

Deployment credentials are stored as Worker Secrets, outside your public repository. To change a runtime secret, open **Workers & Pages → your Worker → Settings → Variables and Secrets**, use the Secret type and deploy the change. Build environment variables are a separate setting. [Cloudflare Secrets documentation](https://developers.cloudflare.com/workers/configuration/secrets/)

### Recover or replace credentials

- **Forgot the management username or password:** expand **Use an admin token** on the login page, enter `ADMIN_TOKEN`, then reset the account in **Settings → Login account**.
- **Forgot `ADMIN_TOKEN`:** Cloudflare does not show a saved Secret's original value. Replace `ADMIN_TOKEN` in the Worker settings above and deploy it, then enter the new token. Browsers need to sign in again; your management account and music data remain.
- **Forgot the player password:** sign in to management, view or change it under **WebDAV players → Show credentials**, and update your players. Once saved there, these credentials override the initial `DAV_*` Secrets.

Upgrades retain Secrets and D1, so credentials do not need to be generated again. Music-provider sign-in is stored by its plugin, separately from these credentials.

## Daily operation

- **Plugins:** upload a ZIP or provide its download link in management, then wait for completion. No core rebuild or local Wrangler command is needed for each install.
- **Content:** persistent refresh tasks retain progress across page reloads. Existing contents stay readable while they update.
- **Continue after closing the page:** the default minute Cron advances one step, prioritizing plugin changes over directory work. Keeping management open advances tasks continuously. Set `triggers.crons` to `[]` if you prefer to resume by reopening the page.
- **Caching and usage:** metadata lives in D1; audio streams on demand. Players and OpenList can cache it themselves. Choose scheduled refresh scopes to match what you use.

The hosts share plugin and file semantics, while Worker pages respect invocation budgets. The source package's verification record describes free-plan and large-library evidence; successful paid-account deployment is not a free-quota measurement.

## Upgrade the core and WebUI while retaining plugins

Plugins installed through management may differ from your original local build. Use the upgrade assembler in the matching complete source package. It reads the existing Worker's exact plugin modules and replaces the core and WebUI while retaining D1, configuration and Secrets.

Install locked source dependencies, wait for any plugin change to finish, and provide the existing publishing token through `CF_API_TOKEN` or `CLOUDFLARE_API_TOKEN`:

```sh
bun run build:web
bun scripts/build-worker-upgrade.ts \
  --config /absolute/path/to/existing/wrangler.jsonc \
  --out /absolute/path/to/musicfs-upgrade
```

Use an output directory separate from the existing configuration directory. Assembly prepares files without deploying. Apply all migrations from the new directory to the existing database, then deploy:

```sh
bunx wrangler@4.119.0 d1 migrations apply musicfs --remote \
  --config /absolute/path/to/musicfs-upgrade/wrangler.jsonc
bunx wrangler@4.119.0 deploy \
  --config /absolute/path/to/musicfs-upgrade/wrangler.jsonc \
  --keep-vars --autoconfig=false
```

`--keep-vars` preserves existing variables; Secrets remain available. Finish this assembly and deployment before starting another plugin change. Open the new page, check your sources and folders, and read an existing file. [Wrangler deployment options](https://developers.cloudflare.com/workers/wrangler/commands/workers/#deploy)

## Files in the deployment package

| File | Purpose |
|---|---|
| `worker.mjs`, `core.mjs`, `registry.mjs` | Entry, common core and executable plugin registry |
| `plugins/<revision>/…` | Preloaded plugin modules; activation still happens through management |
| `plugin-packages/` | Original plugin ZIPs selected during the build |
| `bundle.json` | Exact modules, plugins and source identity |
| `web/` | Common management interface |
| `migrations/` | Ordered D1 migrations |
| `wrangler.jsonc` | Worker name, DB, ASSETS, Cron and compatibility configuration |

## Help and backups

View runtime logs under your Worker's **Observability** page in Cloudflare. The template records application warnings, errors and uncaught exceptions without a log for every scan or Range request. See [IO diagnostics](logging.md) for temporary debug logging and correlation fields.

| Symptom | Check |
|---|---|
| Plugin publishing is not configured | Verify `CF_API_TOKEN`, account ID and Worker name |
| Install or migration is still pending | View its progress; reopening resumes the same operation |
| A new folder is temporarily unavailable | Check refresh or file preparation, then retry the client |
| Database columns are missing after upgrade | Apply every migration from the new package to the same D1 |

Export D1:

```sh
bunx wrangler@4.119.0 d1 export musicfs --remote --output /absolute/path/to/musicfs-backup.sql
```

Keep your deployment configuration, your copy of the Secrets and the plugin release ZIPs as well. D1 holds sources and folders, while executable plugins are deployed with the Worker. [D1 export command](https://developers.cloudflare.com/d1/wrangler-commands/#d1-export)

Core changes and local verification are covered in the [development guide](development.md).
