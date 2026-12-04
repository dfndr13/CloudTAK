<p align=center><img src='./app/public/CloudTAKLogo.svg' alt='CloudTAK Logo' width='128'/></p>

<h1 align=center>CloudTAK</h1>

<p align=center>Full Featured in-browser TAK Client</p>
<p align=center>&</p>
<p align=center>Facilitate ETL operations to bring non-TAK data sources into a TAK Server</p>

<p align='center'>
    <a href="https://codecov.io/gh/dfpc-coe/CloudTAK" >
        <img src="https://codecov.io/github/dfpc-coe/CloudTAK/graph/badge.svg?token=O9PK0XT9Z2"/>
    </a>
</p>

<img src='./docs/Screenshot.png' alt='Screenshot of CloudTAK'/>

## Documentation

Deployment, local development, and administration guidance now live in the CloudTAK documentation site so the repo root is not a second source of truth.

- Deployment: https://docs.cloudtak.io/deploy/
- Local development: https://docs.cloudtak.io/develop/
- Administration: https://docs.cloudtak.io/admin/

> [!NOTE]
> Local development and Docker Compose expose the core map experience, but a full AWS deployment is still required for the complete optional ETL infrastructure.

## Fork notes: offline address search

This fork builds the [location search plugin](https://github.com/dfndr13/cloudtak-plugin-location-search) into CloudTAK, so addresses and places can be searched with no network. To do the same on your own copy:

- **Plugin:** a tracked copy lives at `app/plugins/address-search`. It comes from the plugin fork, without `cli/`, `test/`, `bench/` or `node_modules/`. `app/.gitignore`, `app/eslint.config.js` and `app/tsconfig.json` each have an entry for it.
- **Data:** `docker-compose.yml` mounts `./data/address-packs` at `/home/etl/app/dist/address-packs` in the `api` service. Put the `.pack` files and `packs.json` there. Each browser then downloads them by itself, and new packs need no rebuild. The [plugin README](https://github.com/dfndr13/cloudtak-plugin-location-search#setup-step-by-step) explains how to build them.
- **Main search box:** `app/src/components/CloudTAK/util/SearchBox.vue` lists "Addresses & Places" from the packs through `window['addresssearch:api']`. This works offline, and a failing online provider doesn't hide the results. The change is only in this fork. On stock CloudTAK, results appear only in the plugin's own search bar.
- **Online search:** CloudTAK's server-side place search needs an ArcGIS or OpenStreetMap (Photon) provider in the server settings. Neither is on by default, and without one the packs are the only source of address results.
- **Docker build:** from v13.118, upstream's `.dockerignore` excludes `app/plugins/*`, so plugins kept in that folder silently disappear from the image, even though tests still pass. This fork removes those lines. Keep them removed when merging upstream, and before going live confirm the plugin is in the built image: `docker run --rm --entrypoint sh <image> -c 'grep -l "Search Addresses" /home/etl/app/dist/assets/*'`.
- **TAK Portal marketplace:** don't install or update this plugin from it, because that replaces the copy here with the original plugin.

CloudTAK and the plugin are both AGPL-3.0, so if you run a modified copy on a server other people use, you must offer them the source of your version. OpenStreetMap-based packs have their own credit and sharing terms, covered in the plugin README. This is general information, not legal advice.

## Fork notes: Replay

This fork includes the [Replay plugin](https://github.com/dfndr13/cloudtak-replay-plugin) v2 as a tracked copy: the web plugin in `app/plugins/replay` and its server route in `api/stateless/routes/plugin-replay.ts`. It changes no core CloudTAK file, so upstream merges need nothing special for it.

- **Play and Save:** pick a date, From and To, and everything you can see or one Data Sync; the browser plays it straight from TAK Server's history (`GET /api/replay/mission-uids` filters a Data Sync). **Save** copies the same window hour by hour into `replay_recording` / `replay_recording_part`, kept until someone deletes it.
- **Only archived data:** TAK Server stores a CoT only if its input or data feed has Archive on, so feeds with Archive off can't be recorded. There is no single-channel option: TAK's history API doesn't say which channel a CoT came on.
- **Features:** a trigger on `profile_features` copies every saved version into `replay_shape_history`. It never blocks a save; old rows are cleaned up after 180 days by default.
- **Updating:** take new versions from the plugin repo, not from the TAK Portal marketplace.

## Fork notes: still-image camera links

Some camera feeds, such as state DOT snapshot cameras, publish a still picture instead of a video stream. When a CoT's `__video` `url` points at a picture (jpg, png and other image links), stock CloudTAK's radial play button opens nothing, because the player only plays streams. In this fork, `app/src/components/CloudTAK/util/FloatingVideo.vue` shows the picture in the same video pane instead:

- It is loaded through CloudTAK's existing image proxy (`/api/proxy/image`), so the page's content security policy needs no new image sources.
- It refreshes every 10 seconds while the pane is open.
- "Push to Video Wall" is hidden for pictures. Streams and video leases work as before.

The feed only needs to put the picture's address in `__video url`. ATAK reads the `ConnectionEntry` inside `__video`, so one CoT can serve both.


