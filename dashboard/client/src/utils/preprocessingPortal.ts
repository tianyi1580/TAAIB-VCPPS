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
 * Live Node-RED dashboard URL — same query keys as preprocessing openDashboard():
 * userId, companyId, simulationSMID, vcppsId [, processAreaSMID]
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
    userId: String(params.userId || '').trim(),
    companyId: String(params.companyID || '').trim(),
    simulationSMID: String(params.simulationSMID || '').trim(),
    vcppsId: String(params.vcppsId || '').trim(),
  });
  const processArea = String(params.processAreaSMID || '').trim();
  if (processArea && processArea !== 'N/A') {
    query.set('processAreaSMID', processArea);
  }
  const base = `https://nodered.tiemac.com/dashboard/?${query.toString()}`;
  return withAccessTokenHash(base, params.accessToken);
}

function withAccessTokenHash(base: string, accessToken?: string | null): string {
  const token = accessToken?.trim();
  if (!token) return base;
  return `${base}#access_token=${encodeURIComponent(token)}`;
}
