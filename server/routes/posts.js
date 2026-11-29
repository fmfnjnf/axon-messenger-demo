const express = require('express');
const router  = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const { getComments, addComment } = require('../controllers/commentController');

router.get( '/:postId/comments', authMiddleware, getComments);
router.post('/:postId/comments', authMiddleware, addComment);

module.exports = router;
