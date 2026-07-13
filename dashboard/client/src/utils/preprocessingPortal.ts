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
  const token = params.accessToken?.trim();
  if (!token) return base;
  return `${base}#access_token=${encodeURIComponent(token)}`;
}
