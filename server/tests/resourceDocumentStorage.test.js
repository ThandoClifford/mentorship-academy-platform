import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  deleteStoredResourceDocument,
  getResourceDocumentFormat,
  getResourceDocumentPath,
  MAX_RESOURCE_DOCUMENT_SIZE_BYTES,
  storeResourceDocument,
} from '../utils/resourceDocumentStorage.js';
import createTestPdf from './helpers/createTestPdf.js';

test('stores a PDF under a generated key and keeps only a safe display filename', async () => {
  const buffer = createTestPdf();
  const stored = await storeResourceDocument({
    originalname: '../../mentorship-guide.pdf',
    mimetype: 'application/pdf',
    size: buffer.length,
    buffer,
  });

  try {
    assert.match(stored.documentKey, /^[a-f0-9-]{36}\.pdf$/i);
    assert.equal(stored.originalFilename, 'mentorship-guide.pdf');
    assert.equal(stored.mimeType, 'application/pdf');
    assert.equal(stored.size, buffer.length);
    assert.deepEqual(await readFile(getResourceDocumentPath(stored.documentKey)), buffer);
  } finally {
    await deleteStoredResourceDocument(stored.documentKey);
  }
});

test('rejects a MIME type or extension that does not match document content', () => {
  const pdfBuffer = createTestPdf();
  assert.throws(
    () => getResourceDocumentFormat({
      originalname: 'guide.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('not a PDF'),
      size: 9,
    }),
    (error) => error.statusCode === 400,
  );
  assert.throws(
    () => getResourceDocumentFormat({
      originalname: 'guide.exe',
      mimetype: 'application/pdf',
      buffer: pdfBuffer,
      size: pdfBuffer.length,
    }),
    (error) => error.statusCode === 400,
  );
});

test('accepts each supported document extension with its matching signature and MIME type', () => {
  const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00]);
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]);
  const formats = [
    { filename: 'guide.pdf', mimetype: 'application/pdf', buffer: createTestPdf() },
    { filename: 'guide.doc', mimetype: 'application/msword', buffer: ole },
    {
      filename: 'guide.docx',
      mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: zip,
    },
    { filename: 'sheet.xls', mimetype: 'application/vnd.ms-excel', buffer: ole },
    {
      filename: 'sheet.xlsx',
      mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: zip,
    },
    { filename: 'slides.ppt', mimetype: 'application/vnd.ms-powerpoint', buffer: ole },
    {
      filename: 'slides.pptx',
      mimetype: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      buffer: zip,
    },
  ];

  formats.forEach((format) => {
    assert.equal(
      getResourceDocumentFormat({
        ...format,
        originalname: format.filename,
        size: format.buffer.length,
      }).mimeType,
      format.mimetype,
    );
  });
});

test('rejects oversized documents and unsafe stored keys', () => {
  assert.throws(
    () => getResourceDocumentFormat({
      originalname: 'large.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.alloc(MAX_RESOURCE_DOCUMENT_SIZE_BYTES + 1),
      size: MAX_RESOURCE_DOCUMENT_SIZE_BYTES + 1,
    }),
    (error) => error.statusCode === 413,
  );
  assert.throws(
    () => getResourceDocumentPath('../outside.pdf'),
    (error) => error.statusCode === 404,
  );
});
