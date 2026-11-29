const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const { getPhotos, getLinks } = require('../controllers/mediaController');

// Cross-chat media aggregation for the global-search discovery panel.
// Auth-only — both endpoints scope results to the requester's chat
// memberships in the controller, so there's no membership check at
// the route layer.

router.get('/photos', authMiddleware, getPhotos);
router.get('/links',  authMiddleware, getLinks);

module.exports = router;
