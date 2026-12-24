# Sit Rep for CloudTAK

A read-only situation report for any area in the United States, inside CloudTAK, from public agency data and the Sit Rep catalogs.

> **Made in collaboration with [TAKWERX](https://github.com/takwerx)**, based on the idea of their [Sit Rep](https://github.com/takwerx/sit-rep) for ATAK.
>
> Much of the data comes through TAKWERX: evacuation zones, road incidents, hospitals, airspace, power lines and more are read from the Sit Rep catalogs they publish, with their permission. The Genasys Protect evacuation zones come through TAKWERX's own connection to Genasys. Thank you.
>
> Found a problem? Please [open an issue here](https://github.com/dfndr13/cloudtak-plugin-sit-rep/issues). Data problems are passed on to TAKWERX.
>
> The data belongs to the agencies and projects named in each section of the report.

**Minimum CloudTAK: v14.17.0**. No upper limit.

## Using it

Open **Sit Rep** in the CloudTAK menu and pick an area: search for a county or city, draw an area by tapping its corners, use what the map shows, or use a shape already on your map. Sections with places have a **Show on map** switch. **Copy** copies the whole report as text.

The outline, the drawing, the places and the lines (power lines, airspace, evacuation zones) show only in your own browser. They are not saved as map items or sent to TAK Server. An area can be up to 10,000 square miles.

## What a report covers

| Section | Source |
|---|---|
| Jurisdiction | US Census Bureau |
| Weather alerts, weather and daylight | National Weather Service |
| Evacuation zones | Genasys Protect, Cal OES, CAL FIRE, Oregon OEM and county or state agencies (named with the zones), through the Sit Rep catalogs, and the county's own notices where listed under [Local sources](#local-sources) |
| Road incidents | Each state's traveler information system (the state agency is named with each incident), through the Sit Rep catalogs, and the county's own closures where listed under [Local sources](#local-sources) |
| Shelters and supply points | The county's own list of open places ([Local sources](#local-sources) only) |
| Calls for service | The agency's own public call feed, listed in the Sit Rep catalogs (a few cities) |
| Flight restrictions | FAA |
| Airspace (Class B, C, D, military operations, restricted areas) | FAA data, through the Sit Rep catalogs |
| Wildfires, current and past | National Interagency Fire Center |
| People | CDC and US Census Bureau |
| Hospitals (ER, trauma level, burn and pediatric care, helipad) | CMS, HHS, HIFLD and state agencies, through the Sit Rep catalogs |
| Nursing homes and dialysis | CMS Care Compare, through the Sit Rep catalogs |
| Stations, jails and schools | USGS National Map |
| Supplies and services (urgent care, pharmacies, fuel, groceries, animal shelters, fairgrounds) | Overture Maps places, through the Sit Rep catalogs |
| Cooling and warming centers | The city's own list, through the Sit Rep catalogs (a few cities) |
| Local resources (fire districts, outdoor sirens, levees, storm water pumps) | The county's and cities' own maps ([Local sources](#local-sources) only) |
| Flood zones | FEMA, through Esri |
| Dams | US Army Corps of Engineers |
| Power plants | US Energy Information Administration |
| Power lines | © OpenStreetMap contributors (ODbL), through Overture Maps and the Sit Rep catalogs |
| Airports and heliports | FAA, through US DOT |
| Military sites | US DOT |
| Terrain | USGS |
| Hazard ratings, disaster declarations | FEMA |
| Recent earthquakes | USGS |

Each section is fetched on its own. If a source does not answer, that section says so and the rest of the report still works. Evacuation zones, calls and cooling or warming centers exist only where an agency publishes them: elsewhere those sections say so.

The airspace data is FAA data. This plugin is not endorsed by the FAA.

## The Sit Rep catalogs

TAKWERX publishes the catalogs behind Sit Rep and lets this plugin use them. The plugin follows their rules:

- It fetches only while someone makes a report, never ahead of time, and only from the CloudTAK server. The browser never sees the catalog addresses.
- It checks each catalog at most once a day, asking with the catalog's ETag, and takes addresses from the catalogs.
- If a catalog's layout is not what this version expects, that section says "Not available" and the rest of the report still works.
- A city's call feed is read from the agency itself, at most every 5 minutes even if it failed, and only when a report covers that city.
- Each section shows the original source of its data and any terms the catalog gives, and the panel shows "Data: Sit Rep catalogs (TAKWERX)".

The catalog addresses are for this plugin. Please do not use them as a public API for other apps. Report data problems as an issue on this repository, and they will be passed on.

## Local sources

Some counties and cities publish their own closures, evacuation notices, shelters and reference maps. Where a county is on the list below, a report that covers it includes them, read straight from the agency.

**Nothing local shows in reports for other areas.** No county is a default or comes first: the list only says where local data is available so far.

| Area | Publishers |
|---|---|
| Saline County, Kansas | Saline County; City of Salina |

A report outside these areas has the same national and state sections as always, and Sit Rep does not contact the agencies on this list.

**To add a county**, add an entry to the `LOCAL` list in `server/area-report.ts`, or open an issue with the layer addresses. Many agencies use Esri's standard emergency layers (`RoadClosures_public`, `NoticesAndEvacuations_public`, `Resources_public`). For those, the addresses are all that is needed. Reference layers also need the name of the field to show.

Please add only layers the agency publishes for the public, and never a layer with private people's names or home addresses. Sit Rep does not ask for the contact names, phone numbers or email addresses in the shelter layers.

## Install

You need shell access to the CloudTAK server. Replace `/path/to/CloudTAK` with your CloudTAK folder.

```bash
git clone https://github.com/dfndr13/cloudtak-plugin-sit-rep.git
bash cloudtak-plugin-sit-rep/install.sh /path/to/CloudTAK
cd /path/to/CloudTAK && docker compose up -d --build api
```

The last step rebuilds CloudTAK. Reload CloudTAK in the browser afterwards, and **Sit Rep** is in the menu.

- **Update Sit Rep:** run `git pull` in the plugin folder, then the last two commands again.
- **Update CloudTAK:** before `git pull` in CloudTAK, run `bash install.sh --revert /path/to/CloudTAK` from the plugin folder. Afterwards, install again.
- **Uninstall:** run `bash install.sh --remove /path/to/CloudTAK` from the plugin folder, then rebuild.

The CloudTAK server needs outbound HTTPS to the sources above. No API keys are needed.

## TAK Portal Marketplace

### Configuration required

No additional configuration required. The browser only talks to CloudTAK, so there is nothing to add to the Content-Security-Policy or the Plugin Proxy.

### Catalog entry

```json
{
  "id": "area-report",
  "name": "Sit Rep",
  "description": "A read-only situation report for any US area from public agency data and the TAKWERX Sit Rep catalogs.",
  "repo": "https://github.com/dfndr13/cloudtak-plugin-sit-rep.git",
  "ref": "main",
  "added": "2026-12-18",
  "maintainer": "dfndr13",
  "web": { "source": "plugin", "dest": "area-report" },
  "routes": { "source": "server" },
  "exclude": ["**/*.md"],
  "detectAliases": ["cloudtak-plugin-sit-rep", "cloudtak-plugin-area-report"],
  "detect": ["api/web/plugins/area-report/index.ts", "app/plugins/area-report/index.ts"]
}
```

TAK Portal reads the version and the minimum CloudTAK version from `package.json`, and installs with `install.sh`.

## What it uses from CloudTAK

No CloudTAK file is imported by the browser part, only the plugin API and packages CloudTAK already ships. These are worth checking after a big CloudTAK update:

- `plugin/lib/vendor/MenuTemplate.vue` is a copy of CloudTAK's menu frame.
- `plugin/lib/host.ts` reads the login token from where CloudTAK keeps it.
- The server part imports `common/auth.ts` and `stateless/config.ts`.

## Files

- `plugin/`: the CloudTAK panel. Goes in `app/plugins/area-report/`.
- `server/area-report.ts`: builds the report. Goes in CloudTAK's `api/stateless/lib/`.
- `server/plugin-area-report.ts`: the CloudTAK routes. Goes in `api/stateless/routes/`.
- `scripts/try.mjs`: prints a report without CloudTAK: `node scripts/try.mjs Salina KS city` (Node 24 or later).
- `scripts/check.mjs`: checks the report engine against the live sources.
- `scripts/versions.sh`: checks that the version and the minimum CloudTAK version are the same everywhere.
- `scripts/routes.mjs`: loads the routes in a built CloudTAK API the way v14.21.1 and newer does, and checks that each one asks for a login.

## Credits

- **[TAKWERX](https://github.com/takwerx)**: the idea, from [Sit Rep](https://github.com/takwerx/sit-rep) for ATAK, and the Sit Rep catalogs and relay behind many sections.
- **Genasys Protect**, and the county and state agencies that publish evacuation zones.
- **OpenStreetMap contributors**: power lines, under the [Open Database License](https://www.openstreetmap.org/copyright).
- **[Overture Maps Foundation](https://overturemaps.org)**: supplies and services, and the power line data set.
- **[CloudTAK](https://github.com/dfpc-coe/CloudTAK)**: the menu frame (`plugin/lib/vendor/MenuTemplate.vue`) is copied from it, under AGPL-3.0.
- **Saline County and the City of Salina, Kansas**: closures, notices and local resources from their public maps.
- Every public agency listed under [What a report covers](#what-a-report-covers).

## License

AGPL-3.0, like CloudTAK. See [LICENSE](LICENSE).
