import { useState } from 'react';
import * as resourceService from '../../services/resourceService.js';

export default function ResourceDocumentDownload({ resource, className = '' }) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');

  async function download() {
    setDownloading(true);
    setError('');
    try {
      await resourceService.downloadResourceDocument(resource);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not download this document.');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <span className="resource-document-download">
      <button className={className} type="button" onClick={download} disabled={downloading}>
        {downloading ? 'Downloading…' : 'Download document'}
      </button>
      {error && <span className="resource-document-download-error" role="alert">{error}</span>}
    </span>
  );
}
