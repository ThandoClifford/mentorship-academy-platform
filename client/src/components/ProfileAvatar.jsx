import { useEffect, useState } from 'react';
import { resolveProfilePhotoUrl } from '../utils/profilePhoto.js';

function getInitials(user) {
  const personName = [
    user?.firstName,
    user?.lastName,
  ].filter((part) => typeof part === 'string' && part.trim())
    .join(' ')
    .trim();
  const fallbackName = [user?.fullName, user?.name]
    .find((value) => typeof value === 'string') || '';
  const name = personName || fallbackName;

  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase() || 'U';
}

export default function ProfileAvatar({
  user,
  className = '',
  alt = '',
  previewSrc = '',
  loading = 'lazy',
}) {
  const photoUrl = previewSrc || resolveProfilePhotoUrl(user?.profilePhoto);
  const [failedPhotoUrl, setFailedPhotoUrl] = useState('');
  const hasPhoto = Boolean(photoUrl) && failedPhotoUrl !== photoUrl;
  const classes = ['profile-avatar', className, hasPhoto ? '' : 'placeholder']
    .filter(Boolean)
    .join(' ');

  useEffect(() => {
    setFailedPhotoUrl('');
  }, [photoUrl]);

  return (
    <span className={classes} aria-hidden={!alt ? 'true' : undefined}>
      {hasPhoto ? (
        <img
          src={photoUrl}
          alt={alt}
          loading={loading}
          onError={() => setFailedPhotoUrl(photoUrl)}
        />
      ) : alt ? (
        <span role="img" aria-label={alt}>{getInitials(user)}</span>
      ) : (
        getInitials(user)
      )}
    </span>
  );
}
