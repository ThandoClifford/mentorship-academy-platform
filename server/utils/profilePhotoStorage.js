import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ApiError from './ApiError.js';

const PROFILE_PHOTO_PREFIX = '/api/uploads/profile-photos/';
const PROFILE_PHOTO_DIRECTORY = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../uploads/profile-photos',
);

export const MAX_PROFILE_PHOTO_SIZE_BYTES = 5 * 1024 * 1024;
export const profilePhotoUploadDirectory = PROFILE_PHOTO_DIRECTORY;

const imageFormats = [
  {
    extension: 'jpg',
    mimeType: 'image/jpeg',
    matches(buffer) {
      return buffer.length >= 3 &&
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff;
    },
  },
  {
    extension: 'png',
    mimeType: 'image/png',
    matches(buffer) {
      return buffer.length >= 8 &&
        buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    },
  },
  {
    extension: 'webp',
    mimeType: 'image/webp',
    matches(buffer) {
      return buffer.length >= 12 &&
        buffer.toString('ascii', 0, 4) === 'RIFF' &&
        buffer.toString('ascii', 8, 12) === 'WEBP';
    },
  },
];

export function getProfilePhotoFormat(file) {
  const buffer = file?.buffer;
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ApiError(400, 'Choose a valid JPG, PNG, or WebP image.');
  }
  if (
    buffer.length > MAX_PROFILE_PHOTO_SIZE_BYTES ||
    (Number.isFinite(file.size) && file.size > MAX_PROFILE_PHOTO_SIZE_BYTES)
  ) {
    throw new ApiError(413, 'Profile pictures must be 5 MB or smaller.');
  }

  const format = imageFormats.find((candidate) => candidate.matches(buffer));
  if (!format || format.mimeType !== file.mimetype) {
    throw new ApiError(400, 'Choose a valid JPG, PNG, or WebP image.');
  }
  return format;
}

export async function storeProfilePhoto(file) {
  const format = getProfilePhotoFormat(file);
  const filename = `${randomUUID()}.${format.extension}`;
  await mkdir(PROFILE_PHOTO_DIRECTORY, { recursive: true });
  await writeFile(path.join(PROFILE_PHOTO_DIRECTORY, filename), file.buffer, {
    flag: 'wx',
  });
  return `${PROFILE_PHOTO_PREFIX}${filename}`;
}

export async function deleteStoredProfilePhoto(profilePhoto) {
  if (
    typeof profilePhoto !== 'string' ||
    !profilePhoto.startsWith(PROFILE_PHOTO_PREFIX)
  ) {
    return;
  }

  const filename = profilePhoto.slice(PROFILE_PHOTO_PREFIX.length);
  if (!/^[a-f0-9-]{36}\.(jpg|png|webp)$/i.test(filename)) return;

  try {
    await unlink(path.join(PROFILE_PHOTO_DIRECTORY, filename));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
