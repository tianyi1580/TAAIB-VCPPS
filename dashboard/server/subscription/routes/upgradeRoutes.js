const express = require('express');
const { requirePlatformAdmin, requireWriteAdmin } = require('../middleware/subscriptionAuth');
const upgradeService = require('../services/upgradeService');

const router = express.Router();
router.use(requirePlatformAdmin);

router.get('/', async (req, res) => {
  try {
    const requests = await upgradeService.listUpgradeRequests(req.query.status);
    res.json({ status: true, requests });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.post('/:requestId/approve', requireWriteAdmin, async (req, res) => {
  try {
    const bypassPayment = Boolean(req.body?.bypassPayment);
    const result = await upgradeService.approveUpgradeRequest(req.params.requestId, req.auth.email, { bypassPayment });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/:requestId/reject', requireWriteAdmin, async (req, res) => {
  try {
    const request = await upgradeService.rejectUpgradeRequest(req.params.requestId, req.auth.email, req.body.notes);
    res.json({ status: true, request });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.delete('/:requestId', requireWriteAdmin, async (req, res) => {
  try {
    const TenantUpgradeRequest = require('../models/TenantUpgradeRequest');
    const request = await TenantUpgradeRequest.findByIdAndDelete(req.params.requestId);
    if (!request) return res.status(404).json({ status: false, message: 'Request not found' });
    const { writeAudit } = require('../services/auditService');
    await writeAudit({ actorEmail: req.auth.email, actionType: 'upgrade_request.deleted', targetEntityType: 'tenant_upgrade_request', targetEntityId: req.params.requestId, summary: `Deleted upgrade request ${req.params.requestId}` });
    res.json({ status: true, deleted: true });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

module.exports = router;
