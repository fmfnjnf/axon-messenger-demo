const express = require('express');
const router  = express.Router();
const authMiddleware    = require('../middleware/authMiddleware');
const { searchMessages } = require('../controllers/searchController');

router.get('/messages', authMiddleware, searchMessages);

module.exports = router;
