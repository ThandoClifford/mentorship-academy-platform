import assert from 'node:assert/strict';
import { test } from 'node:test';
import Resource from '../models/Resource.js';
import requireRole from '../middleware/requireRole.js';
import {
  createResource,
  getResourceDocument,
  listAdminResources,
} from '../services/resourceService.js';
import {
  deleteStoredResourceDocument,
  getResourceDocumentPath,
  storeResourceDocument,
} from '../utils/resourceDocumentStorage.js';
import createTestPdf from './helpers/createTestPdf.js';

const adminId = '65a000000000000000000001';
const resourceId = '65a000000000000000000002';

function fakeResource(payload) {
  return {
    ...payload,
    _id: resourceId,
    createdBy: null,
    async populate() {
      return this;
    },
    toObject() {
      return { ...this };
    },
  };
}

test('creates DOCUMENT resources from a stored file without exposing its storage key', async () => {
  const originalCreate = Resource.create;
  const originalFind = Resource.find;
  const pdf = createTestPdf();
  let storedDocumentKey = '';
  let createdRecord;
  Resource.create = async (payload) => {
    storedDocumentKey = payload.documentKey;
    createdRecord = fakeResource(payload);
    return createdRecord;
  };
  Resource.find = () => ({
    sort() {
      return this;
    },
    populate() {
      return this;
    },
    lean: async () => [createdRecord],
  });

  try {
    const resource = await createResource(
      adminId,
      {
        title: 'Mentorship Guide',
        type: 'DOCUMENT',
        category: 'MENTORSHIP',
        audience: JSON.stringify(['MENTEE']),
        url: 'https://example.invalid/should-not-be-used',
      },
      {
        originalname: 'guide.pdf',
        mimetype: 'application/pdf',
        size: pdf.length,
        buffer: pdf,
      },
    );

    assert.equal(resource.type, 'DOCUMENT');
    assert.equal(resource.url, '');
    assert.equal(resource.document.originalFilename, 'guide.pdf');
    assert.equal(resource.document.size, pdf.length);
    assert.equal(Object.hasOwn(resource, 'documentKey'), false);
    assert.ok(storedDocumentKey);

    const listedResources = await listAdminResources();
    assert.equal(listedResources[0].document.originalFilename, 'guide.pdf');
    assert.equal(Object.hasOwn(listedResources[0], 'documentKey'), false);
  } finally {
    Resource.create = originalCreate;
    Resource.find = originalFind;
    await deleteStoredResourceDocument(storedDocumentKey);
  }
});

test('preserves external URL resources without requiring a file', async () => {
  const originalCreate = Resource.create;
  Resource.create = async (payload) => fakeResource(payload);

  try {
    const resource = await createResource(adminId, {
      title: 'External article',
      type: 'ARTICLE',
      category: 'CAREER',
      audience: ['ALL'],
      url: 'https://example.com/article',
    });

    assert.equal(resource.url, 'https://example.com/article');
    assert.equal(resource.document, null);
  } finally {
    Resource.create = originalCreate;
  }
});

test('requires ADMIN role for admin-only resource actions', async () => {
  const roleGuard = requireRole('ADMIN');
  const error = await new Promise((resolve) => {
    roleGuard({ user: { role: 'MENTEE' } }, {}, resolve);
  });

  assert.equal(error.statusCode, 403);
});

test('document access enforces audience and allows the stored file for eligible users', async () => {
  const originalFindById = Resource.findById;
  const pdf = createTestPdf();
  const stored = await storeResourceDocument({
    originalname: 'guide.pdf',
    mimetype: 'application/pdf',
    size: pdf.length,
    buffer: pdf,
  });
  const record = {
    type: 'DOCUMENT',
    documentKey: stored.documentKey,
    documentOriginalFilename: stored.originalFilename,
    documentMimeType: stored.mimeType,
    published: true,
    audience: ['MENTEE'],
  };
  Resource.findById = () => ({ lean: async () => record });

  try {
    await assert.rejects(
      getResourceDocument(resourceId, { role: 'MENTOR' }),
      (error) => error.statusCode === 403,
    );
    const document = await getResourceDocument(resourceId, { role: 'MENTEE' });
    assert.equal(document.filePath, getResourceDocumentPath(stored.documentKey));
    assert.equal(document.originalFilename, 'guide.pdf');
    record.published = false;
    record.audience = ['ADMIN'];
    const adminDocument = await getResourceDocument(resourceId, { role: 'ADMIN' });
    assert.equal(adminDocument.filePath, getResourceDocumentPath(stored.documentKey));
  } finally {
    Resource.findById = originalFindById;
    await deleteStoredResourceDocument(stored.documentKey);
  }
});
