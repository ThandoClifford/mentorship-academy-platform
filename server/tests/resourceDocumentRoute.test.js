import assert from 'node:assert/strict';
import express from 'express';
import { test } from 'node:test';
import Resource from '../models/Resource.js';
import errorHandler from '../middleware/errorHandler.js';
import resourceRoutes, { adminRouter } from '../routes/resourceRoutes.js';
import {
  deleteStoredResourceDocument,
  storeResourceDocument,
} from '../utils/resourceDocumentStorage.js';
import createTestPdf from './helpers/createTestPdf.js';

const resourceId = '65a000000000000000000002';

test('requires authentication before the admin resource upload route', async () => {
  const app = express();
  app.use('/api/admin/resources', adminRouter);
  app.use(errorHandler);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });

  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/resources`, {
      method: 'POST',
    });
    assert.equal(response.status, 401);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('streams a stored PDF through the resource route without exposing its storage key', async () => {
  const originalFindById = Resource.findById;
  const pdf = createTestPdf();
  const stored = await storeResourceDocument({
    originalname: 'guide.pdf',
    mimetype: 'application/pdf',
    size: pdf.length,
    buffer: pdf,
  });
  Resource.findById = () => ({
    lean: async () => ({
      type: 'DOCUMENT',
      documentKey: stored.documentKey,
      documentOriginalFilename: stored.originalFilename,
      documentMimeType: stored.mimeType,
      published: true,
      audience: ['ALL'],
    }),
  });

  const app = express();
  app.use('/api/resources', resourceRoutes);
  app.use(errorHandler);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });

  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/resources/${resourceId}/document`);
    const contents = Buffer.from(await response.arrayBuffer());

    assert.equal(response.status, 200);
    assert.deepEqual(contents, pdf);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.match(response.headers.get('content-disposition'), /attachment; filename="guide\.pdf"/);
    assert.equal(response.headers.get('content-disposition').includes(stored.documentKey), false);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    Resource.findById = originalFindById;
    await deleteStoredResourceDocument(stored.documentKey);
  }
});
