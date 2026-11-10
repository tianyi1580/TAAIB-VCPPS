# UI script tags (do not replace index.html / index.js)

Copy the `.mjs` files into the live named volume, then add only these lines
immediately before `</body>` in each live `index.html`. Do not overwrite
`index.html` or `index.js` (they differ from the package overlay).

Live destinations:
- `/data/uibuilder/plc-logic/src/` (container `nodered`)
- `/data/uibuilder/dashboard/src/`

Also keep a repo copy under `nodered/uibuilder/.../src/` if you want git history;
git does not update the named volume.

`nextgen-cp121-extensions.mjs` and `verified-topology.mjs` are imported by the
workbenches module. They must be copied next to it, but they do not need their
own `<script>` tags.

## /plc-logic `index.html` (add both lines)

    <script type="module" src="./startup-config-dashboard.mjs"></script>
    <script type="module" src="./nextgen-operator-workbenches.mjs"></script>

## /dashboard `index.html` (add this line)

    <script type="module" src="./nextgen-operator-workbenches.mjs"></script>

No Node-RED restart is required for static UI files (refresh the browser).
Rollback: remove the script tags and the copied `.mjs` files.
