import {
  listResourcesForPublic,
  getResourceById,
  listAdminResources,
  getResourceDocument,
  createResource,
  updateResource,
  publishResource,
  unpublishResource,
  deleteResource,
} from '../services/resourceService.js';
import { logAdminAction } from '../services/auditService.js';
import ApiError from '../utils/ApiError.js';

export async function listResources(request, response) {
  const resources = await listResourcesForPublic(request.user);
  response.status(200).json({ resources });
}

export async function getResource(request, response) {
  const { id } = request.params;
  const resource = await getResourceById(id, request.user);
  response.status(200).json({ resource });
}

export async function getResourceDocumentHandler(request, response, next) {
  const document = await getResourceDocument(request.params.id, request.user);
  response.set('X-Content-Type-Options', 'nosniff');
  response.set('Cache-Control', 'private, no-store');
  response.type(document.mimeType);
  response.download(document.filePath, document.originalFilename, (error) => {
    if (!error || response.headersSent) return;
    if (error.code === 'ENOENT') {
      next(new ApiError(404, 'Resource document not found.'));
      return;
    }
    next(error);
  });
}

export async function listAdminResourcesHandler(_request, response) {
  const resources = await listAdminResources();
  response.status(200).json({ resources });
}

export async function createAdminResource(request, response) {
  const resource = await createResource(request.user._id, request.body ?? {}, request.file);
  await logAdminAction({
    actor: request.user._id,
    action: 'RESOURCE_CREATED',
    entityType: 'RESOURCE',
    entityId: resource.id,
    metadata: { title: resource.title },
  });
  response.status(201).json({ resource });
}

export async function updateAdminResource(request, response) {
  const { id } = request.params;
  const resource = await updateResource(request.user._id, id, request.body ?? {}, request.file);
  await logAdminAction({
    actor: request.user._id,
    action: 'RESOURCE_UPDATED',
    entityType: 'RESOURCE',
    entityId: resource.id,
    metadata: { title: resource.title },
  });
  response.status(200).json({ resource });
}

export async function publishAdminResource(request, response) {
  const { id } = request.params;
  const resource = await publishResource(id);
  await logAdminAction({
    actor: request.user._id,
    action: 'RESOURCE_PUBLISHED',
    entityType: 'RESOURCE',
    entityId: resource.id,
    metadata: { title: resource.title },
  });
  response.status(200).json({ resource });
}

export async function unpublishAdminResource(request, response) {
  const { id } = request.params;
  const resource = await unpublishResource(id);
  await logAdminAction({
    actor: request.user._id,
    action: 'RESOURCE_UNPUBLISHED',
    entityType: 'RESOURCE',
    entityId: resource.id,
    metadata: { title: resource.title },
  });
  response.status(200).json({ resource });
}

export async function deleteAdminResource(request, response) {
  const { id } = request.params;
  const result = await deleteResource(id);
  await logAdminAction({
    actor: request.user._id,
    action: 'RESOURCE_DELETED',
    entityType: 'RESOURCE',
    entityId: id,
    metadata: { deleted: true },
  });
  response.status(200).json(result);
}
