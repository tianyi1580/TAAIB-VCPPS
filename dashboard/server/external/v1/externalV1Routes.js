const express = require('express');
const {
  requireExternalAuth,
  requireStarterCatalogAccess,
  requireStarterCatalogWriteAccess,
  externalV1Cors,
} = require('./requireExternalAuth');
const service = require('./externalV1Service');

const router = express.Router();
router.use(externalV1Cors);

function sendError(res, err) {
  const statusCode = err.statusCode || 500;
  return res.status(statusCode).json({ status: false, message: err.message || 'Request failed' });
}

router.get('/clients', requireExternalAuth, async (req, res) => {
  try {
    const items = await service.listClients({
      authViaApiKey: req.authViaApiKey,
      auth: req.auth,
    });
    res.json({ status: true, items });
  } catch (err) {
    sendError(res, err);
  }
});

router.get('/clients/:companyId/vcpps', requireExternalAuth, async (req, res) => {
  try {
    const items = await service.listClientVcpps(req.params.companyId);
    res.json({ status: true, companyId: String(req.params.companyId), items });
  } catch (err) {
    sendError(res, err);
  }
});

router.get('/clients/:companyId/vcpps/:simulationSMID/aas', requireExternalAuth, async (req, res) => {
  try {
    const payload = await service.composeFullAas(req.params.companyId, req.params.simulationSMID);
    res.json({ status: true, ...payload });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/clients/:companyId/vcpps/:simulationSMID/start', requireExternalAuth, async (req, res) => {
  try {
    const result = await service.setRuntimeStatus({
      companyId: req.params.companyId,
      simulationSMID: req.params.simulationSMID,
      status: 'running',
    });
    res.json({ status: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/clients/:companyId/vcpps/:simulationSMID/stop', requireExternalAuth, async (req, res) => {
  try {
    const result = await service.setRuntimeStatus({
      companyId: req.params.companyId,
      simulationSMID: req.params.simulationSMID,
      status: 'stopped',
    });
    res.json({ status: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

router.get('/industry-starters', requireExternalAuth, async (req, res) => {
  try {
    const items = await service.listIndustryStarters({ status: req.query.status });
    res.json({ status: true, items });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/industry-starters/:templateId/start', requireExternalAuth, requireStarterCatalogWriteAccess, async (req, res) => {
  try {
    const result = await service.setStarterRuntimeStatus(req.params.templateId, 'running');
    res.json({ status: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/industry-starters/:templateId/stop', requireExternalAuth, requireStarterCatalogWriteAccess, async (req, res) => {
  try {
    const result = await service.setStarterRuntimeStatus(req.params.templateId, 'stopped');
    res.json({ status: true, ...result });
  } catch (err) {
    sendError(res, err);
  }
});

module.exports = router;
