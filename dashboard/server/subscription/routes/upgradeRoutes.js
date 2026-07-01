const express = require('express');
const { requirePlatformAdmin } = require('../middleware/subscriptionAuth');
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

router.post('/:requestId/approve', async (req, res) => {
  try {
    const result = await upgradeService.approveUpgradeRequest(req.params.requestId, req.auth.email, req.body.requiresNewCheckout);
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/:requestId/reject', async (req, res) => {
  try {
    const request = await upgradeService.rejectUpgradeRequest(req.params.requestId, req.auth.email, req.body.notes);
    res.json({ status: true, request });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

module.exports = router;
