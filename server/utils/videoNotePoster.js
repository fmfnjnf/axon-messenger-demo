const path = require('path')

// fluent-ffmpeg is optional at the package level (same pattern voiceController
// and videoNoteTranscoder use) so the server boots even on a machine without
// ffmpeg — generateVideoPoster will then throw a recognizable error and the
// caller can fall through (no poster stored, client uses its own capture path).
let ffmpeg = null
try {
  ffmpeg = require('fluent-ffmpeg')
} catch { /* ffmpeg unavailable — handled per call below */ }

function videoFilenameToPosterFilename(videoFilename) {
  return videoFilename.replace(/\.mp4$/, '.jpg')
}

function generateVideoPoster(videoPath, outputDir) {
  return new Promise((resolve, reject) => {
    if (!ffmpeg) return reject(new Error('ffmpeg not configured'))
    const filename = videoFilenameToPosterFilename(path.basename(videoPath))
    const outPath  = path.join(outputDir, filename)
    ffmpeg(videoPath)
      .on('end',   () => resolve({ path: outPath, filename }))
      .on('error', reject)
      .screenshots({
        // 50 ms in dodges the often-black first frame from camera notes.
        timestamps: ['00:00:00.05'],
        filename,
        folder: outputDir,
        // Cap the long edge at 320 to keep posters small (~10-30 KB JPEG)
        // — far cheaper than the 5 MB video itself, which is the whole
        // point of this utility.
        size: '320x?',
      })
  })
}

module.exports = { videoFilenameToPosterFilename, generateVideoPoster }
