import multer from 'multer';
import ApiError from '../utils/ApiError.js';
import { MAX_RESOURCE_DOCUMENT_SIZE_BYTES } from '../utils/resourceDocumentStorage.js';

const acceptedMimeTypes = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

const uploadSingleResourceDocument = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_RESOURCE_DOCUMENT_SIZE_BYTES,
    files: 1,
    fields: 10,
    parts: 11,
  },
  fileFilter(_request, file, callback) {
    if (!acceptedMimeTypes.has(file.mimetype)) {
      callback(new ApiError(400, 'Choose a PDF, DOC, DOCX, XLS, XLSX, PPT, or PPTX document.'));
      return;
    }
    callback(null, true);
  },
}).single('document');

export default function resourceDocumentUpload(request, response, next) {
  if (!request.is('multipart/form-data')) {
    next();
    return;
  }

  uploadSingleResourceDocument(request, response, (error) => {
    if (!error) {
      next();
      return;
    }

    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        next(new ApiError(
          413,
          `Documents must be ${Math.ceil(MAX_RESOURCE_DOCUMENT_SIZE_BYTES / (1024 * 1024))} MB or smaller.`,
        ));
        return;
      }
      next(new ApiError(400, 'Upload one document at a time.'));
      return;
    }

    next(error);
  });
}
