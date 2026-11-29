const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const { addOrToggleReaction, getReactions } = require('../controllers/reactionController');

router.post('/',  authMiddleware, addOrToggleReaction);
router.get('/',   authMiddleware, getReactions);

module.exports = router;
