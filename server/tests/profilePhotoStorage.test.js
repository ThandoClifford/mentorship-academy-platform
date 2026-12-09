import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  deleteStoredProfilePhoto,
  MAX_PROFILE_PHOTO_SIZE_BYTES,
  profilePhotoUploadDirectory,
  storeProfilePhoto,
} from '../utils/profilePhotoStorage.js';

const imageFixtures = [
  {
    name: 'JPEG',
    mimetype: 'image/jpeg',
    buffer: Buffer.from([0xff, 0xd8, 0xff, 0x00]),
    extension: 'jpg',
  },
  {
    name: 'PNG',
    mimetype: 'image/png',
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    extension: 'png',
  },
  {
    name: 'WebP',
    mimetype: 'image/webp',
    buffer: Buffer.from('RIFF0000WEBP', 'ascii'),
    extension: 'webp',
  },
];

test('stores supported image signatures under generated profile-photo paths', async () => {
  for (const fixture of imageFixtures) {
    const storedPath = await storeProfilePhoto({
      buffer: fixture.buffer,
      size: fixture.buffer.length,
      mimetype: fixture.mimetype,
    });

    try {
      assert.match(
        storedPath,
        new RegExp(`^/api/uploads/profile-photos/[a-f0-9-]{36}\\.${fixture.extension}$`, 'i'),
      );
      const filename = path.basename(storedPath);
      const savedFile = await readFile(path.join(profilePhotoUploadDirectory, filename));
      assert.deepEqual(savedFile, fixture.buffer, `${fixture.name} contents are preserved`);
    } finally {
      await deleteStoredProfilePhoto(storedPath);
    }
  }
});

test('rejects a MIME type that does not match the image signature', async () => {
  await assert.rejects(
    storeProfilePhoto({
      buffer: imageFixtures[0].buffer,
      size: imageFixtures[0].buffer.length,
      mimetype: 'image/png',
    }),
    (error) => error.statusCode === 400,
  );
});

test('rejects files larger than the profile-photo limit', async () => {
  await assert.rejects(
    storeProfilePhoto({
      buffer: Buffer.alloc(MAX_PROFILE_PHOTO_SIZE_BYTES + 1),
      size: MAX_PROFILE_PHOTO_SIZE_BYTES + 1,
      mimetype: 'image/jpeg',
    }),
    (error) => error.statusCode === 413,
  );
});
