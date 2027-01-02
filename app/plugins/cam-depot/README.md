# Cam Depot for CloudTAK

Public traffic cameras on the CloudTAK map. Find a camera in the side panel or on the map, then see its latest picture or play live video in CloudTAK's video pane.

> An independent CloudTAK plugin, inspired by takwerx's [Cam Depot](https://github.com/takwerx/cam-depot) for ATAK.
>
> **The camera list comes from TAKWERX.** Every camera, video link and picture link is read from the Cam Depot catalog that TAKWERX publishes, used with their permission. Some video goes through their relay.
>
> **The plugin itself is not made or supported by TAKWERX.** It shares no code with Cam Depot. Please report problems with this plugin here, not to TAKWERX.
>
> The cameras belong to the agencies shown on each camera.

## What it does

- **Side panel** (main menu → Cam Depot): pick one or more states and Canadian provinces, show or hide the cameras, search by name, "on screen only", and a picture or play button per camera with its provider.
- **Sync** (the button at the top of the panel): checks for a newer camera catalog and reloads the camera lists. See [The Sync button](#the-sync-button).
- **Filters** (map and list): show every camera, live video only, picture only, fire cameras or offline only; one provider; one or more counties.
- **Search** (3 or more letters) looks through the picked states in the browser and through every other state on the server (name, road, county or provider; first 50 shown). The server reads every state's files the first time anyone searches, 4 at a time, then only again after the catalog changes.
- **Big selections:** when more than 2,000 cameras match, only the 2,000 nearest the map view become markers, and they follow the map as it moves.
- **Favorites:** a star on each camera; "Favorites only" lists them across every state, picked or not. Saved in the browser.
- **Camera markers** on the map: real CoT markers of the camera type `b-m-p-s-p-loc` with CloudTAK's built-in camera icon (same as a TAK camera feed), coloured green = live video, blue = picture only, gray = offline (from the catalog's status feed). Click one for CloudTAK's radial menu; its play button opens the camera.
- **Pictures** open in CloudTAK's video pane (from the panel or the radial play button) and refresh every 15 seconds (the most some providers allow).
- **Live video** plays through a temporary CloudTAK video lease.
- The markers are local to each browser: added like CoT received from the server, never archived, so CloudTAK never sends them to TAK Server. They carry a 15-minute stale time and are refreshed every 5 minutes.

## The Sync button

You don't need Sync day to day: the server checks the catalog by itself once a day, whenever someone uses the plugin. Press Sync when the catalog was just republished (for example a provider's links were fixed) and you want the change now, or when the camera list or a camera's links look out of date.

What it does:

1. Asks CloudTAK's server to check the Cam Depot catalog for changes now. The check uses the catalog's ETag, so an unchanged catalog costs one small request.
2. Drops the camera lists the browser has loaded and fetches them again from the server, so markers, filters, counties and providers match the current catalog.
3. Shows a note under the filters:
   - **New camera catalog loaded**: the catalog had changed; state files are fetched fresh as they're picked.
   - **Camera catalog is up to date**: nothing changed since the last check.
   - **Checked recently - camera lists reloaded**: the server already checked in the last 10 minutes (one check per 10 minutes for the whole server, to respect TAKWERX's load rules), so only the browser's lists were reloaded.

While it runs, the button shows a spinner and can't be pressed again.

What it doesn't do: it keeps your favorites, filters and picked states (only a picked state that is no longer in the catalog is dropped), and it doesn't reload the plugin itself. After a CloudTAK or plugin update, close every CloudTAK tab and open a new one: an old tab keeps running the old plugin code, and Sync won't fix that. It has nothing to do with the Sync button in takwerx's Cam Depot for ATAK; pressing one doesn't update the other.

## Where the cameras come from

CloudTAK's own server fetches every list (`server/plugin-cam-depot.ts`, installed as `api/stateless/routes/plugin-cam-depot.ts`). The browser only talks to CloudTAK, so no Content-Security-Policy changes are needed.

Every state and province comes from the Cam Depot catalog by TAKWERX (`mapdepot.takwerx.org/camdepot/catalog.json`): 42 US states and 13 Canadian provinces and territories as of November 2026.

Catalog rules (TAKWERX's terms): the catalog is read at most once a day with its ETag, or on Sync (at most once per 10 minutes per server); each state's file is downloaded only when someone picks that state and kept until the catalog changes; every host and stream address comes from the catalog; if the catalog's format isn't one this plugin knows, the catalog is skipped quietly. Credit shown in the panel and on each camera: "Camera data: Cam Depot (TAKWERX)", the camera's provider, and the provider's attribution and license where the catalog gives one.

- **Video** uses the stream link the catalog gives (some go through TAKWERX's relay, which handles expiring tokens). A stream is opened only when someone picks a camera, and CloudTAK closes it when the video pane closes. MJPEG links can't be played by CloudTAK, so those cameras show as picture only.
- **Camera status** (online/offline): each state's status file from the catalog, with the catalog's live status feed on top. The server polls that feed every 15 seconds (only the changes come back), and only while some browser is showing cameras: it stops a minute after the last one stops asking. Browsers ask this server every 15 seconds, only while cameras are on the map and the tab is in view.
- **Pictures** without their own link (mostly ALERT West cameras) come from the catalog's live picture lookup through `/api/cam-depot/still/<camera>.jpg`, at most one fetch per camera per 15 seconds for the whole server. That route has no login (the video pane loads it as an image) and only answers for cameras in the catalog.

## Hide a provider

To leave a provider's cameras out of Cam Depot on your server, set `CAM_DEPOT_HIDE_PROVIDERS` for CloudTAK's `api` service to the provider names shown on the cameras, separated by commas:

```yaml
services:
    api:
        environment:
            - CAM_DEPOT_HIDE_PROVIDERS=ABC,XYZ
```

Then run `docker compose up -d api`. Those cameras are gone from the map, the list, search and pictures for everyone; a saved favorite of one no longer opens. Until someone opens a state, the state list still shows the catalog's full count for it.

## Requirements

- **No change to CloudTAK's own files for pictures.** Pictures open in Cam Depot's own picture pane (`plugin/lib/StillPane.vue`). Older versions patched CloudTAK's video pane; the installer takes that old change out if it finds it, and keeps any other change you made to that file.
- **Minimum CloudTAK: v14.4.0** (no upper limit), declared in `package.json` (`cloudtak.minVersion`). A [build check](.github/workflows/build-check.yml) installs Cam Depot with `install.sh` into the minimum and the latest CloudTAK on every push and daily: it checks the installer left CloudTAK's video pane unchanged and runs CloudTAK's own build gates.
- CloudTAK's server needs outbound HTTPS to the catalog and the picture hosts, and CloudTAK's media server needs outbound HTTPS to the stream hosts.

## Install

Clone this repository, run the installer against your CloudTAK checkout, and rebuild:

```sh
git clone https://github.com/dfndr13/cloudtak-plugin-cam-depot.git
bash cloudtak-plugin-cam-depot/install.sh /path/to/CloudTAK
cd /path/to/CloudTAK && docker compose up -d --build api
```

The installer only changes files, and each step is skipped if it's already done, so it's safe to run again. It:

1. copies `plugin/` to `app/plugins/cam-depot`;
2. copies the server route (`server/plugin-cam-depot.ts`) to `api/stateless/routes/`;
3. takes out the old picture change to CloudTAK's video pane, if an older Cam Depot applied it (nothing to do on a clean CloudTAK);
4. adds `!app/plugins/cam-depot` to `.dockerignore` (standard CloudTAK leaves plugin folders out of the image) and to `app/.gitignore` where needed;
5. only with `--with-test-fixture`: adds the plugin's six routes to `api/test/fixtures/get_schema.json`, so CloudTAK's API tests pass. A running server doesn't need this; use it only if you run CloudTAK's tests.

Steps 3 to 5 change files that CloudTAK tracks in git. They are listed in `package.json` (`cloudtakMarketplace.touches`).

You can also install or update it from the TAK Portal CloudTAK Marketplace: it runs this same `install.sh`, then rebuilds CloudTAK.

## Updating CloudTAK

Because the installer changes files CloudTAK tracks in git, `git pull` (and `./cloudtak.sh update`) stops with "Your local changes ... would be overwritten by merge" whenever CloudTAK changes one of them. Undo Cam Depot's changes first, update, then install again:

```sh
bash cloudtak-plugin-cam-depot/install.sh --revert /path/to/CloudTAK
cd /path/to/CloudTAK && git pull        # or ./cloudtak.sh update
bash /path/to/cloudtak-plugin-cam-depot/install.sh /path/to/CloudTAK
docker compose up -d --build api
```

`--revert` undoes only Cam Depot's own edits (the old picture patch if present, the ignore-file lines, the test routes) and keeps the plugin folder and server route. If one of those files also has your own changes, they are kept and the installer says so.

## Uninstall

```sh
bash cloudtak-plugin-cam-depot/install.sh --remove /path/to/CloudTAK
cd /path/to/CloudTAK && docker compose up -d --build api
```

`--remove` undoes the same edits as `--revert` and also deletes `app/plugins/cam-depot` and the server route. The TAK Portal CloudTAK Marketplace runs it when you uninstall Cam Depot there.

## Phone apps (iOS and Android)

The CloudTAK phone apps run CloudTAK's own build, so a plugin built into your server's web app is not in them. Cam Depot also comes as an uploaded plugin bundle (CloudTAK v14.2+ runtime plugins) for the apps:

1. Install Cam Depot on the server first (above): the bundle uses its server routes.
2. Build the file: `npm install && npm run bundle` makes `release/cam-depot-<version>.tar.gz` (Node 24+). Release pages carry it ready-made.
3. CloudTAK admin: **Admin -> Config -> Plugins**, upload the file and enable it.
4. On the phone: **Settings -> Plugins**, load Cam Depot.

Don't load the bundle in a web browser on a server that has Cam Depot built in: you would get it twice.

On the web and in the apps, video opens in CloudTAK's own video pane. Pictures open in Cam Depot's own picture pane (refreshed every 15 s through CloudTAK's image proxy), also when a camera is opened with the radial play button.

## Repository layout

| Path | Installed to |
|---|---|
| `plugin/` | `app/plugins/cam-depot/` (browser part) |
| `server/plugin-cam-depot.ts` | `api/stateless/routes/plugin-cam-depot.ts` |
| `install.sh` | run once per CloudTAK checkout; `--revert` before a CloudTAK update, `--remove` to uninstall |
| `patches/floating-video-stills.patch` | not applied any more: `install.sh` uses it to undo the change older versions made |
| `plugin/bundle.ts`, `vite.bundle.config.ts`, `scripts/bundle.mjs` | build the phone-app bundle (`npm run bundle`) |
| `scripts/routes.mjs` | checks that the routes load on newer CloudTAK and ask for a login, except the picture route |

## Changes

The version shows at the bottom of the Cam Depot panel (`plugin/version.ts`).

### v1.3.2

- New optional server setting `CAM_DEPOT_HIDE_PROVIDERS`: leave out every camera of the providers you name. See [Hide a provider](#hide-a-provider). Without it nothing changes.

### v1.3.1

- Fixed "Still image unavailable" on cameras whose picture comes from the live picture lookup. The picture host labels some pictures as plain files; Cam Depot now looks at the file itself instead of its label.
- Only the server route changed, so CloudTAK has to be rebuilt. Phone apps use the same server route and need no new bundle.

### v1.3.0

Minimum CloudTAK v14.4.0, no upper limit.

**Changed**
- Pictures on the web now open in Cam Depot's own picture pane, as they already did in the phone apps. Cam Depot no longer changes CloudTAK's video pane (`FloatingVideo.vue`), so a CloudTAK update can no longer stop on a patch that does not apply. ([#5](https://github.com/dfndr13/cloudtak-plugin-cam-depot/issues/5))

**Upgrade notes**
- Run `install.sh` again after updating. If an older Cam Depot patched `FloatingVideo.vue`, the installer takes that change out and keeps any other change you made to the file. If it can't separate the two, it leaves the file alone and says so; pictures work either way. Then rebuild CloudTAK (`docker compose up -d --build api`).
- Phone apps: no change in behaviour; this release carries `cam-depot-1.3.0.tar.gz`.

### v1.2.4

Minimum CloudTAK v14.4.0, no upper limit.

**Fixed**
- CloudTAK v14.21.1 and newer did not start with Cam Depot installed: CloudTAK now needs every route to say who may use it, and stops if one does not. Every Cam Depot route now says so ([#4](https://github.com/dfndr13/cloudtak-plugin-cam-depot/issues/4)).
- Pictures of cameras without their own picture link (mostly ALERT West) did not load, because CloudTAK asked for a login on that route. It works without a login again, for known cameras only.

**New**
- `scripts/routes.mjs` loads the routes the way newer CloudTAK does and calls each one without a login. The daily build check runs it.

**Upgrade notes**
- On CloudTAK v14.21.1 or newer, install this version before you rebuild.

### v1.2.3

Minimum CloudTAK v14.4.0, no upper limit.

**Changed**
- Cam Depot has its own menu icon, a dome camera. It used the same icon as CloudTAK's Videos.

### v1.2.2

Minimum CloudTAK v14.4.0, no upper limit.

**Fixed**
- Installing on CloudTAK v14.15.0 and later failed CloudTAK's app type check (`vue-tsc`): the menu frame copy (`plugin/lib/vendor/MenuTemplate.vue`) read the back history through `router.options.history.state`, which newer CloudTAK no longer types. It now reads `window.history.state?.back`, as CloudTAK's own menu frame does ([#3](https://github.com/dfndr13/cloudtak-plugin-cam-depot/issues/3)).

**Tested**
- Clean CloudTAK v14.4.0 and v14.17.0: install, picture patch, plugin step, app lint, app type check, app build with Cam Depot in the bundle, API lint, API type check, `--revert` and `--remove` leave the checkout clean.

**Upgrade notes**
- Phone apps: nothing changed in the plugin itself apart from the menu fix and the version number; this release carries `cam-depot-1.2.2.tar.gz`.

### v1.2.1

Minimum CloudTAK v14.4.0, no upper limit.

**Fixed**
- Installing Cam Depot no longer blocks CloudTAK updates for good ([#2](https://github.com/dfndr13/cloudtak-plugin-cam-depot/issues/2)). `install.sh --revert` undoes Cam Depot's edits to CloudTAK's tracked files before `git pull`; see Updating CloudTAK.
- `install.sh` no longer edits `api/test/fixtures/get_schema.json` by default, the file CloudTAK changes most often. Use `--with-test-fixture` to run CloudTAK's API tests.

**New**
- `install.sh --remove` uninstalls Cam Depot (the TAK Portal CloudTAK Marketplace calls it on uninstall).
- `package.json` lists the CloudTAK files the installer changes (`cloudtakMarketplace.touches`), for tools that update CloudTAK.
- The build check also runs `--revert` and `--remove` and checks CloudTAK's checkout is left clean.

**Tested**
- Clean CloudTAK v14.13.1: install, `--revert` (clean `git status`), install again, `--with-test-fixture`, `--remove`; reverting an install made by v1.2.0; a CloudTAK update that changes `.dockerignore` and `get_schema.json` fails without `--revert` and works with it; your own edits in those files are kept.

**Upgrade notes**
- An existing install keeps its routes in `get_schema.json` until you run `--revert` once; after that, re-install without `--with-test-fixture` unless you run CloudTAK's tests.
- Phone apps: nothing changed in the plugin itself apart from the version number; the 1.2.0 bundle keeps working, and this release carries `cam-depot-1.2.1.tar.gz`.

### v1.2.0

Minimum CloudTAK v14.4.0, no upper limit.

**New**
- Cam Depot for the CloudTAK phone apps: an uploaded plugin bundle (`release/cam-depot-<version>.tar.gz`, `npm run bundle`). Pictures open in Cam Depot's own picture pane there, also from the radial play button.

**Maintenance**
- The plugin no longer imports CloudTAK's own source files: server address, login token, map and floating panes are read from CloudTAK at run time (`plugin/lib/host.ts`), and the menu frame is a copy (`plugin/lib/vendor/MenuTemplate.vue`). The web plugin works as before, picture patch included.
- The build check also builds the bundle.

**Tested**
- Clean CloudTAK v14.4.0 and v14.9.0 with `install.sh`: picture patch applies; plugin step, app lint, vue-tsc and vite build (Cam Depot in the bundle), API OXLint and tsc pass.
- `npm run bundle` builds `release/cam-depot-<version>.tar.gz` (manifest.json + index.js).

**Upgrade notes**
- Web: nothing special (re-run `install.sh` and rebuild as usual).
- Phone apps: upload `cam-depot-1.2.0.tar.gz` from this release (see Phone apps above).

### v1.1.3

Minimum CloudTAK v14.4.0, no upper limit (was: any CloudTAK with the image proxy).

**Maintenance**
- Minimum CloudTAK declared in `package.json` (`cloudtak.minVersion`), so the TAK Portal CloudTAK Marketplace knows which versions Cam Depot supports.
- New build check (`.github/workflows/build-check.yml`): on every push, pull request and daily, Cam Depot is installed with `install.sh` into a clean copy of the minimum and the latest CloudTAK. It checks that the picture patch applied (so the play button still shows pictures) and runs CloudTAK's build gates (plugin step, app lint, type check and build, API lint and type check). A failed daily run opens an issue.
- No change to the plugin itself.

**Tested**
- Clean CloudTAK v14.9.0 with `install.sh`: picture patch applies (also on v14.6.1); app lint, vue-tsc and vite build (Cam Depot in the bundle); API OXLint and tsc pass.

**Upgrade notes**
- Nothing special.

### v1.1.2

Works with CloudTAK that has the image proxy (`/api/proxy/image`). No change to the supported versions.

**Maintenance**
- The plugin folder now carries a `package.json` with the version (`plugin/package.json`, installed to `app/plugins/cam-depot/`). The TAK Portal CloudTAK Marketplace reads the version of an installed plugin from there, so it can show which version is installed. The root `package.json` stays for the latest-version check; keep both equal to `plugin/version.ts`.

**Tested**
- Clean CloudTAK v13.128.0: install copies the file, and a second install changes nothing.
- Not run: lint, type checks (no code changed except the version number).

**Upgrade notes**
- Nothing special.

### v1.1.1

Works with CloudTAK that has the image proxy (`/api/proxy/image`). No change to the supported versions.

**Enhancements**
- The States button reads "Pick state(s)" until a state is chosen (was "Pick states"), since one state is enough.

**Maintenance**
- README: installing or updating from the TAK Portal CloudTAK Marketplace is fine (it runs this `install.sh`); the old "don't use the marketplace" line is gone. Tested on a clean v13.128.0.
- Added a `package.json` that carries the version, so the TAK Portal CloudTAK Marketplace shows it. It is not installed into CloudTAK; keep it equal to `plugin/version.ts`.

### v1.1.0
- No state is picked for first-time users (was Kansas); the States button reads "Pick states" until one is chosen.
- A saved state that is no longer in the catalog is dropped instead of being swapped for the first state in the list.

### v1.0.0
- Every state and province from the Cam Depot catalog, status, filters, favorites, search across all states, Sync button.

## License

AGPL-3.0, like CloudTAK.
