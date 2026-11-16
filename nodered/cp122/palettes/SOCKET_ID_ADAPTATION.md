# Socket-id adaptation (our copies only)

Michael's gateways treat `resolveTarget()` as both "session is trusted" and the
uibuilder `_socketId`, and they require that value to equal `actor.clientId`.
On this host `taaibAddendumTrustedUiTarget` returns the **clientId**, so replies
would be sent to a socket that does not exist.

`settings-hooks.candidate.js` returns the verified `msg._socketId` from
`resolveTarget` / `trustedTarget` (WP08: `{ socketId }`).

To match that contract, these shipped copies dropped the `=== actor.clientId`
check and treat a non-empty `resolveTarget` string as the socket id:

- `foundation/nodes/foundation.js`
- `foundation/lib/admin/cp01-startup-service.js`
- `wp04/nodes/wp04-readiness.js`
- `wp04/lib/startup-readiness.js`
- `wp05/nodes/wp05-gateway.js`
- `wp05/lib/wp05-guided-service.js`
- `wp06/nodes/wp06-gateway.js`
- `wp06/lib/wp06-guided-service.js`
- `wp07/nodes/wp07-gateway.js`
- `wp07/lib/wp07-guided-service.js`

This is an open item for Michael: the unmodified package still has the original check.
