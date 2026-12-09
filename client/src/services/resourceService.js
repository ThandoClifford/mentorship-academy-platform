import api from './api.js';

export async function listResources() {
  const response = await api.get('/resources');
  return response.data;
}

export async function downloadResourceDocument(resource) {
  const response = await api.get(
    `/resources/${encodeURIComponent(resource.id)}/document`,
    { responseType: 'blob', timeout: 120000 },
  );
  const objectUrl = URL.createObjectURL(response.data);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = resource.document?.originalFilename || `${resource.title || 'resource'}-document`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
