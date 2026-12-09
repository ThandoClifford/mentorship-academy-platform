import multer from 'multer';
import ApiError from '../utils/ApiError.js';
import { MAX_PROFILE_PHOTO_SIZE_BYTES } from '../utils/profilePhotoStorage.js';

const acceptedMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

const uploadSingleProfilePhoto = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_PROFILE_PHOTO_SIZE_BYTES,
    files: 1,
    fields: 0,
    parts: 1,
  },
  fileFilter(_request, file, callback) {
    if (!acceptedMimeTypes.has(file.mimetype)) {
      callback(new ApiError(400, 'Choose a JPG, PNG, or WebP image.'));
      return;
    }
    callback(null, true);
  },
}).single('profilePhoto');

export default function profilePhotoUpload(request, response, next) {
  uploadSingleProfilePhoto(request, response, (error) => {
    if (!error) {
      next();
      return;
    }

    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        next(new ApiError(413, 'Profile pictures must be 5 MB or smaller.'));
        return;
      }
      next(new ApiError(400, 'Upload one profile picture at a time.'));
      return;
    }

    next(error);
  });
}
