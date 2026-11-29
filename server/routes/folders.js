const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const {
  getFolders,
  createFolder,
  updateFolder,
  deleteFolder,
} = require('../controllers/folderController');

router.get('/',       authMiddleware, getFolders);
router.post('/',      authMiddleware, createFolder);
router.put('/:id',    authMiddleware, updateFolder);
router.delete('/:id', authMiddleware, deleteFolder);

module.exports = router;
