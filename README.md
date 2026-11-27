# ⚑ Flagsmith Lens

**See and flip your Flagsmith feature flags without leaving VS Code. Built for self-hosted Flagsmith, and it works with Flagsmith Cloud too.**

LaunchDarkly, Statsig, PostHog and GrowthBook all have a VS Code extension. Flagsmith didn't. So when you self-host Flagsmith, you read `isFeatureEnabled('new_checkout')` in your code and still have to open a browser tab, find the project, then the environment, then the flag, just to learn whether it's on in production.

Flagsmith Lens puts that answer right above the line of code.

> Built for **Toggle Wars: The Flagsmith Experimentation Hackathon**, Track 03: Build on Open Source Flagsmith.

## What it does

| Feature | What you see |
|---|---|
| **Live CodeLens** | Above every line that mentions a flag: `⚑ new_checkout   🟢 Development   🟢 Staging   🔴 Production`. Click it to toggle. |
| **Hover card** | Hover a flag key to see its description plus state and value in every environment, with a *Toggle…* link. |
| **Flags sidebar** | A Flagsmith panel in the activity bar. Each flag expands into its environments, each with a checkbox. Tick it to turn the flag on. |
| **Production guard** | Environments matching `flagsmithLens.protectedEnvironments` (default `prod`) need a confirmation in a modal before any change. |
| **Missing-flag warnings** | `isFeatureEnabled('dark_mod')` gets a squiggle when that flag doesn't exist in Flagsmith, which catches typos and flags someone deleted. |
| **Quick fix: create flag** | `Ctrl+.` on that squiggle creates the flag in Flagsmith, switched off in every environment. |
| **Find unused flags** | Scans the workspace and lists flags that exist in Flagsmith but are never referenced in code, along with where they are still on. These are your flag-debt cleanup list. |
| **One-command self-hosting** | `docker compose up -d` runs Flagsmith, and `npm run seed` creates a demo project, environments and flags. |

Flag states refresh every 30 s (configurable), and immediately after you toggle from VS Code. Your API key is kept in VS Code's Secret Storage and never in settings files.

Flag detection is language-agnostic: any quoted string that exactly matches a flag name counts. Missing-flag detection understands the flag-reading calls of the JS/React, Node, Python, Go, Java and Flutter SDKs.

## Quick start (about 5 minutes)

**Requires:** Docker Desktop, Node.js 18+, VS Code 1.85+.

```bash
git clone https://github.com/YOUR_GITHUB_USER/flagsmith-lens
cd flagsmith-lens
docker compose up -d            # self-hosted Flagsmith on http://localhost:8000
npm install && npm run compile
```

1. **Create your admin account.** Open <http://localhost:8000> and sign up. If it asks for an initial admin, go to <http://localhost:8000/api/v1/users/config/init/>. Then create an organisation.
2. **Create an Organisation API key.** Go to *Organisation settings → API Keys → Create*. It looks like `ser.xxxx`.
3. **Seed a demo project.** Optional, but it makes the demo instant:
   ```bash
   FLAGSMITH_API_KEY=ser.xxxx npm run seed          # PowerShell: $env:FLAGSMITH_API_KEY="ser.xxxx"; npm run seed
   node sample-app/server.mjs                       # http://localhost:3000
   ```
4. **Run the extension.** Press `F5` in VS Code to launch an Extension Development Host. Alternatively, run `npm run package` and install the `.vsix` through *Extensions → … → Install from VSIX*.
5. **Connect it.** Run **Flagsmith: Set API Key** and paste the key, then open `sample-app/server.mjs`.

In Codespaces, devcontainers or CI you can set the `FLAGSMITH_API_KEY` environment variable instead of pasting the key. The key from Secret Storage wins if both are set.

For Flagsmith Cloud, set `flagsmithLens.apiUrl` to `https://api.flagsmith.com`.

## Settings

| Setting | Default | |
|---|---|---|
| `flagsmithLens.apiUrl` | `http://localhost:8000` | Your Flagsmith API (self-hosted or `https://api.flagsmith.com`) |
| `flagsmithLens.projectId` | `0` | Project for this workspace. `0` picks the only project, or asks you once. |
| `flagsmithLens.protectedEnvironments` | `prod` | Case-insensitive regex. Matching environments need a confirmation before a toggle. |
| `flagsmithLens.refreshSeconds` | `30` | How often flag states are pulled |
| `flagsmithLens.codeLens` | `true` | Show or hide the inline states |
| `flagsmithLens.include` / `exclude` | source files / `node_modules` etc. | What *Find Unused Flags* scans |

## How it uses Flagsmith

Flagsmith Lens talks to the **Flagsmith Admin API** (`/api/v1`) of your self-hosted instance with an Organisation API key (`Authorization: Api-Key …`):

| Call | Used for |
|---|---|
| `GET /projects/`, `GET /environments/?project=` | Pick the project and list its environments |
| `GET /projects/{id}/features/` | Flag names and descriptions for CodeLens, hovers and the scanners |
| `GET /environments/{key}/featurestates/` | The environment-default state and value of each flag |
| `PATCH /environments/{key}/featurestates/{id}/` | Toggle from the CodeLens, hover or sidebar checkbox |
| `POST /projects/{id}/features/` | The *Create flag* quick fix |

The sample app (`sample-app/server.mjs`) reads its flags from the public SDK endpoint `GET /api/v1/flags/`. Every element on the page (theme, promo banner, checkout button, search box) is driven by a flag, so you can toggle a flag in VS Code, refresh the page, and watch it change.

## Project layout

```
docker-compose.yml   self-hosted Flagsmith (Postgres + API/dashboard)
src/core.ts          Flagsmith API client and flag scanners (pure, unit-tested)
src/extension.ts     VS Code wiring: CodeLens, hover, sidebar, diagnostics, commands
scripts/seed.mjs     creates the demo project, environments and flags
sample-app/          tiny storefront driven by flags
test/                node:test unit tests (npm test)
```

## Development

```bash
npm test         # compile + unit tests
npm run watch    # recompile on save, then F5 in VS Code
npm run package  # build flagsmith-lens-x.y.z.vsix
```

## Known limits

- Toggles change the **environment default** only. Segment and identity overrides are shown in the Flagsmith dashboard, not in the editor.
- Environments with Feature Versioning v2 turned on reject the v1 feature-state update endpoint, so toggling there fails with an error message. Reading still works.

## License

MIT
