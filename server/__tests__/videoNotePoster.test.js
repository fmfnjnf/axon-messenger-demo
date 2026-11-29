const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const {
  videoFilenameToPosterFilename,
  generateVideoPoster,
} = require('../utils/videoNotePoster')

describe('videoFilenameToPosterFilename', () => {
  it('replaces .mp4 extension with .jpg', () => {
    expect(videoFilenameToPosterFilename('video-abc-1234.mp4')).toBe('video-abc-1234.jpg')
  })
})

// Tiny fixture generation. Each test file gets its own isolated tmp dir to
// avoid cross-test contamination when vitest runs files in parallel. The
// fixture itself is built once via ffmpeg's lavfi `testsrc` source — a
// 1-second 64×64 pattern, a few KB on disk. We can't ship the binary in git
// without bloating the repo, and we already require ffmpeg to be present
// where this test runs (poster generation is the whole point).
const FIXTURES_DIR  = path.join(__dirname, '__fixtures__')
const TMP_OUTPUT    = path.join(__dirname, '__tmp_posters__')
const TINY_MP4_PATH = path.join(FIXTURES_DIR, 'tiny.mp4')

function ensureTinyFixture() {
  if (fs.existsSync(TINY_MP4_PATH)) return true
  fs.mkdirSync(FIXTURES_DIR, { recursive: true })
  const result = spawnSync('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=64x64:rate=10',
    '-pix_fmt', 'yuv420p', TINY_MP4_PATH,
  ], { stdio: 'pipe' })
  return result.status === 0 && fs.existsSync(TINY_MP4_PATH)
}

describe('generateVideoPoster (integration)', () => {
  let fixtureReady = false

  beforeAll(() => {
    fixtureReady = ensureTinyFixture()
  })

  beforeEach(() => {
    fs.mkdirSync(TMP_OUTPUT, { recursive: true })
  })

  afterEach(() => {
    fs.rmSync(TMP_OUTPUT, { recursive: true, force: true })
  })

  it('writes a non-empty JPEG poster from a real video', async (ctx) => {
    if (!fixtureReady) {
      ctx.skip('ffmpeg not available — fixture could not be generated')
      return
    }
    const result = await generateVideoPoster(TINY_MP4_PATH, TMP_OUTPUT)
    expect(result.path).toBe(path.join(TMP_OUTPUT, 'tiny.jpg'))
    expect(fs.existsSync(result.path)).toBe(true)
    expect(fs.statSync(result.path).size).toBeGreaterThan(0)
  })
})
