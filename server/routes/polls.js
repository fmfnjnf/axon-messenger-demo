const express = require('express')
const router = express.Router()
const authMiddleware = require('../middleware/authMiddleware')
const { createPoll, votePoll } = require('../controllers/pollController')

router.post('/',             authMiddleware, createPoll)
router.post('/:pollId/vote', authMiddleware, votePoll)

module.exports = router
