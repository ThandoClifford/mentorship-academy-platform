import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ApiError from './ApiError.js';

const DEFAULT_MAX_DOCUMENT_SIZE_BYTES = 20 * 1024 * 1024;
const configuredMaxDocumentSize = process.env.RESOURCE_DOCUMENT_MAX_SIZE_BYTES?.trim();
const configuredMaxDocumentSizeNumber = Number(configuredMaxDocumentSize);

if (
  configuredMaxDocumentSize &&
  (!/^\d+$/.test(configuredMaxDocumentSize) ||
    !Number.isSafeInteger(configuredMaxDocumentSizeNumber) ||
    configuredMaxDocumentSizeNumber <= 0)
) {
  throw new Error('RESOURCE_DOCUMENT_MAX_SIZE_BYTES must be a positive integer.');
}

export const MAX_RESOURCE_DOCUMENT_SIZE_BYTES = configuredMaxDocumentSize
  ? configuredMaxDocumentSizeNumber
  : DEFAULT_MAX_DOCUMENT_SIZE_BYTES;
export const resourceDocumentUploadDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../uploads/resources',
);

const oleHeader = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const zipHeader = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const documentFormats = new Map([
  ['.pdf', { mimeType: 'application/pdf', signature: 'pdf' }],
  ['.doc', { mimeType: 'application/msword', signature: 'ole' }],
  ['.docx', { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', signature: 'zip' }],
  ['.xls', { mimeType: 'application/vnd.ms-excel', signature: 'ole' }],
  ['.xlsx', { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', signature: 'zip' }],
  ['.ppt', { mimeType: 'application/vnd.ms-powerpoint', signature: 'ole' }],
  ['.pptx', { mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', signature: 'zip' }],
]);

function isValidSignature(buffer, signature) {
  if (signature === 'pdf') {
    return buffer.subarray(0, Math.min(buffer.length, 1024)).includes(Buffer.from('%PDF-'));
  }
  if (signature === 'ole') {
    return buffer.length >= oleHeader.length && buffer.subarray(0, oleHeader.length).equals(oleHeader);
  }
  return buffer.length >= zipHeader.length && buffer.subarray(0, zipHeader.length).equals(zipHeader);
}

function getSafeOriginalFilename(originalname) {
  const filename = path.basename(String(originalname || '').replace(/\\/g, '/'))
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 255);
  if (!filename || filename === '.' || filename === '..') {
    throw new ApiError(400, 'Choose a supported document file.');
  }
  return filename;
}

export function getResourceDocumentFormat(file) {
  const buffer = file?.buffer;
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ApiError(400, 'Choose a supported document file.');
  }
  if (
    buffer.length > MAX_RESOURCE_DOCUMENT_SIZE_BYTES ||
    (Number.isFinite(file.size) &&
      (file.size !== buffer.length || file.size > MAX_RESOURCE_DOCUMENT_SIZE_BYTES))
  ) {
    throw new ApiError(
      413,
      `Documents must be ${Math.ceil(MAX_RESOURCE_DOCUMENT_SIZE_BYTES / (1024 * 1024))} MB or smaller.`,
    );
  }

  const filename = getSafeOriginalFilename(file.originalname);
  const extension = path.extname(filename).toLowerCase();
  const format = documentFormats.get(extension);
  if (
    !format ||
    file.mimetype !== format.mimeType ||
    !isValidSignature(buffer, format.signature)
  ) {
    throw new ApiError(400, 'Choose a valid PDF, DOC, DOCX, XLS, XLSX, PPT, or PPTX document.');
  }
  return { ...format, extension, originalFilename: filename };
}

export async function storeResourceDocument(file) {
  const format = getResourceDocumentFormat(file);
  const documentKey = `${randomUUID()}${format.extension}`;
  await mkdir(resourceDocumentUploadDirectory, { recursive: true });
  await writeFile(path.join(resourceDocumentUploadDirectory, documentKey), file.buffer, {
    flag: 'wx',
  });
  return {
    documentKey,
    originalFilename: format.originalFilename,
    mimeType: format.mimeType,
    size: file.buffer.length,
  };
}

export function getResourceDocumentPath(documentKey) {
  if (typeof documentKey !== 'string' || !/^[a-f0-9-]{36}\.(pdf|doc|docx|xls|xlsx|ppt|pptx)$/i.test(documentKey)) {
    throw new ApiError(404, 'Resource document not found.');
  }
  return path.join(resourceDocumentUploadDirectory, documentKey);
}

export async function deleteStoredResourceDocument(documentKey) {
  if (!documentKey) return;
  try {
    await unlink(getResourceDocumentPath(documentKey));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
