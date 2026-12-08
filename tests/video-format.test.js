import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  recordingMimeType,
  videoContentType,
  videoExtension,
} from '../extension/lib/video-format.js';
import { filename } from '../extension/lib/format.js';

test('static/local: new videos require H.264 MP4 with AAC when audio is present', () => {
  const supports = { isTypeSupported: (type) => type.includes('avc1') };
  assert.equal(recordingMimeType(false, supports), 'video/mp4;codecs=avc1.420028');
  assert.equal(recordingMimeType(true, supports), 'video/mp4;codecs=avc1.420028,mp4a.40.2');
  assert.throws(
    () => recordingMimeType(true, { isTypeSupported: (type) => !type.includes('mp4a') }),
    /MP4 recording/,
  );
  assert.throws(
    () => recordingMimeType(false, { isTypeSupported: () => false }),
    /No WebM substitute/,
  );
});

test('static/local: MP4 and legacy WebM filenames and upload MIME types match actual format', () => {
  assert.equal(filename('a/b:c', 'video/mp4;codecs=avc1'), 'a-b-c.mp4');
  assert.equal(filename('legacy', 'video/webm;codecs=vp8'), 'legacy.webm');
  assert.equal(videoContentType('video/mp4;codecs=avc1'), 'video/mp4');
  assert.equal(videoExtension('video/mp4'), 'mp4');
  assert.equal(videoExtension(), 'webm');
  assert.throws(() => videoContentType('text/html'));
});
