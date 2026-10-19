/**
 * Anonymous public starter-document publishing (Phase E).
 * Default OFF — public routes return 404 until explicitly enabled.
 */
function isStarterPublicPublishingEnabled() {
  const raw = String(process.env.STARTER_PUBLIC_PUBLISHING_ENABLED || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

module.exports = {
  isStarterPublicPublishingEnabled,
};
