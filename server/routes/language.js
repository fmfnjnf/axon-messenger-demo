const express = require('express');
const router = express.Router();
const { detectLanguage } = require('../controllers/languageController');

router.get('/', detectLanguage);

module.exports = router;
