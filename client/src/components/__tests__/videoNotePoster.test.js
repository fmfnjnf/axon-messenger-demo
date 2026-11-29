import { pickInitialPoster } from '../videoNotePosterSource'

describe('pickInitialPoster', () => {
  it('prefers server-provided poster URL when given', () => {
    expect(pickInitialPoster({
      serverUrl: '/uploads/video_notes/abc.jpg',
      videoUrl:  '/uploads/video_notes/abc.mp4',
      cache:     new Map(),
    })).toBe('/uploads/video_notes/abc.jpg')
  })
})
