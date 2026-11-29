const express = require('express');
const router  = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const { deleteComment } = require('../controllers/commentController');

router.delete('/:commentId', authMiddleware, deleteComment);

module.exports = router;
