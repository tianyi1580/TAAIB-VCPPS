# Palette versions vs live (.82 Node-RED)

Live today (from earlier inventory):
- `node-red-contrib-taaib-addendum2-import` **0.5.0**
- `node-red-contrib-taaib-group2-engine` **0.6.0**

Compared against the CP07 install tgz files that matched those live versions
(`/workspace/tiemac/cp07-install/04-npm-modules`).

| Package | Package version | vs live | Action |
|---|---|---|---|
| `node-red-contrib-taaib-addendum2-import` | 0.5.0 | Shared runtime files are **byte-identical**. Live tgz also contains extra `references/group2-seed/src/*` not present in this recovered copy (those references were omitted here to keep the zip small). | **Do not reinstall or downgrade.** Leave live 0.5.0 as-is. This folder is a reference copy only. |
| `node-red-contrib-taaib-group2-engine` | 0.6.0 | Same version. The only differing file is `code/integrations/group2/ui/host-service.js` (KPI honesty: BP/AMBP/derived-SKU counts become UNMAPPED instead of fake numbers). Version number does not change, so record the file sha256 after replace. | Optional later replace of **that one file** after backup. Do not `npm install` a downgrade. |
| `node-red-contrib-taaib-group2-promotion` | 0.0.1-cp001 | **New.** Disabled until a node is placed with `enabled: true`. `references/group2-seed` was omitted (docs/reference only). | Install later if wanted; default disabled. |
| `node-red-contrib-taaib-wp08-foundation` | 0.8.0 | New (`taaib-wp08-foundation`) | Install later; nodes default disabled. |
| `wp03-guided-0.3.4.tgz` (`node-red-contrib-taaib-wp03-guided-startup`) | 0.3.4 | New | Install later from the tgz; default disabled. |
| `node-red-contrib-taaib-wp04-readiness` | 0.4.0 | New (`taaib-wp04-readiness`) | Install later; default disabled. |
| `node-red-contrib-taaib-wp05-calculator` | 0.5.0 | New (`taaib-wp05-readiness`) | Install later; default disabled. |
| `node-red-contrib-taaib-wp06-integrity` | 0.6.0 | New (`taaib-wp06-integrity`) | Install later; default disabled. |
| `node-red-contrib-taaib-wp07-assurance` | 0.7.0 | New (`taaib-wp07-assurance`) | Install later; default disabled. |
| `node-red-contrib-taaib-wp08-final-readiness` | 0.8.0 | New (`taaib-wp08-final-readiness`) | Install later; default disabled. |

Host adaptation (see `SOCKET_ID_ADAPTATION.md`): the **copies** of foundation and WP04–WP07 in this folder no longer require `resolveTarget === actor.clientId`. Upstream package files still do. WP08 already uses `{ socketId }` and was not changed.

## Image install

`nodered/Dockerfile` installs these packages into `/usr/src/node-red/node_modules` from the local copies in this folder (and the WP03 tgz). Nodes stay disabled until placed in a flow with `enabled: true`.

Installed in the image: foundation 0.8.0, wp03-guided 0.3.4, wp04 0.4.0, wp05 0.5.0, wp06 0.6.0, wp07 0.7.0, wp08 0.8.0.

Not installed:
- `node-red-contrib-taaib-addendum2-import` 0.5.0 and `node-red-contrib-taaib-group2-engine` 0.6.0 — leave the live copies in `/data/node_modules` untouched.
- `node-red-contrib-taaib-group2-promotion` 0.0.1-cp001 — loading the module throws `MODULE_NOT_FOUND` for `references/group2-seed/src/compiler` (that tree was omitted here). Do not `npm install` it until that path is restored; otherwise Node-RED logs an error on every startup even with no promotion node in the flow.

The group2-engine `host-service.js` KPI honesty fix is a separate step (replace that one live file after backup). It is not part of the image change.

Merging this to `main` rebuilds and restarts Node-RED on the next application deploy. Flows in the `nodered_data` volume are not replaced.
