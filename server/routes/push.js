const express = require('express')
const router  = express.Router()
const auth    = require('../middleware/authMiddleware')
const { getVapidKey, subscribe, unsubscribe } = require('../controllers/pushController')

router.get('/vapid-key',   auth, getVapidKey)
router.post('/subscribe',  auth, subscribe)
router.post('/unsubscribe',auth, unsubscribe)

module.exports = router
