const express        = require('express')
const router         = express.Router()
const path           = require('path')
const multer         = require('multer')
const authMiddleware = require('../middleware/authMiddleware')
const { serveFile, uploadPhoto, servePublicPhoto } = require('../controllers/fileController')

const photoStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '..', 'uploads')),
  filename:    (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase()
    cb(null, `photo_${Date.now()}_${Math.random().toString(36).slice(2)}${ext}`)
  },
})
const photoUpload = multer({
  storage:    photoStorage,
  limits:     { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true)
    else cb(new Error('Only image files are allowed'))
  },
})

router.post('/upload', authMiddleware, (req, res, next) => {
  photoUpload.single('photo')(req, res, err => {
    if (!err) return next()
    const msg = err.code === 'LIMIT_FILE_SIZE'
      ? 'File too large (max 15 MB)'
      : err.message || 'Upload failed'
    return res.status(400).json({ success: false, error: msg })
  })
}, uploadPhoto)
// Public avatar/chat-photo endpoint — must be registered BEFORE the
// generic "/:filename" route, otherwise "public" gets captured as a
// filename by the auth-guarded handler.
router.get('/public/:filename', servePublicPhoto)
router.get('/:filename',  authMiddleware, serveFile)

module.exports = router
