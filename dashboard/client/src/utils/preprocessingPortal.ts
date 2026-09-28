/**
 * Build preprocessing (Smart Manufacturing) portal URL.
 * Access token is passed in the URL hash only — not sent to Node-RED server logs.
 */
export function buildPreprocessingPortalUrl(params: {
  userId: string;
  simulationSMID: string;
  companyID: string;
  accessToken?: string | null;
}): string {
  const query = new URLSearchParams({
    userid: params.userId,
    simulationsmid: params.simulationSMID,
    companyid: params.companyID,
  });
  const base = `https://nodered.tiemac.com/preprocessing/?${query.toString()}`;
  return withAccessTokenHash(base, params.accessToken);
}

/**
 * Live Node-RED UI dashboard URL (advanced). Prefer buildPreprocessingPortalUrl for
 * first open after login — oauth2-proxy on /dashboard/ has broken new-session redirects.
 */
export function buildVcppsRuntimeDashboardUrl(params: {
  userId: string;
  simulationSMID: string;
  companyID: string;
  vcppsId: string;
  processAreaSMID?: string | null;
  accessToken?: string | null;
}): string {
  const query = new URLSearchParams({
    userId: params.userId,
    companyId: params.companyID,
    simulationSMID: params.simulationSMID,
    vcppsId: params.vcppsId,
  });
  if (params.processAreaSMID) query.set('processAreaSMID', params.processAreaSMID);
  const base = `https://nodered.tiemac.com/dashboard/?${query.toString()}`;
  return withAccessTokenHash(base, params.accessToken);
}

function withAccessTokenHash(base: string, accessToken?: string | null): string {
  const token = accessToken?.trim();
  if (!token) return base;
  return `${base}#access_token=${encodeURIComponent(token)}`;
}
