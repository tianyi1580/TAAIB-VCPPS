# CP03 UI Security, Governance and Accessibility Notes

## Security boundaries preserved

The Vue workbench is an evidence/observability client. It must not become an authorization authority.

- Authentication remains owned by the existing TAAIB application.
- Role membership remains owned by the existing platform identity/tenant layer.
- Backend source policy remains authoritative.
- Existing Enforcement remains the final semantic/safety authority.
- No browser-side source credentials are introduced.
- No plant-control write operations are introduced.
- Admin policy mutation is disabled by default.
- The API client accepts inherited headers but does not persist tokens.
- Exported JSON is based on already-normalized workbench records, not raw secret-bearing provider responses.

## Rationale versus chain-of-thought

The UI renders:

- reason codes;
- source selected/skipped state;
- structured rationale supplied by the Director contract;
- policy results;
- evidence gaps.

It must not render private model chain-of-thought or hidden internal reasoning traces.

## Tenant/vCPPS isolation

The selected context remains visible at the top of the workbench. Students should bind it to the current selected-vCPPS state rather than letting users silently create a second, divergent context store.

Every source result shown should be backed by an `EvidenceEnvelope.context` that matches the transaction context.

## Accessibility checklist for integration

The seed uses native controls and text labels, but the deployed integration should additionally run the existing application accessibility checks for:

- keyboard-only mode switching;
- focus order after replay/execute;
- screen-reader labels for parent-shell navigation;
- high-contrast mode if supported by the parent app;
- reduced-motion preference if the parent app provides animation;
- table navigation on narrow displays;
- user-configurable font scaling.

## CSP / download note

`ReplayAuditPanel` uses a browser Blob URL to download JSON. If the deployed Content Security Policy blocks `blob:` URLs, replace `downloadJson()` with the application's established download/export service rather than weakening CSP globally.
