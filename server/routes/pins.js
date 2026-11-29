// Unified per-user pin endpoints — replaces the former
// /api/chats/:id/pin + /api/chats/reorder-pins trio with a polymorphic
// contract that works for chats AND channels. See
// controllers/userPinController.js for the semantics.
//
// Routes are mounted under /api/pins in server/index.js.
const express = require('express');
const router  = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const { pinItem, unpinItem, reorderPins } = require('../controllers/userPinController');

// Literal path first so "reorder" isn't parsed as a kind/id pair.
router.patch('/reorder',       authMiddleware, reorderPins);
router.post  ('/:kind/:id',    authMiddleware, pinItem);
router.delete('/:kind/:id',    authMiddleware, unpinItem);

module.exports = router;
