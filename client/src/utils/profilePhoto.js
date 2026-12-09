import api from '../services/api.js';

const PROFILE_PHOTO_PATH_PREFIXES = [
  '/api/uploads/profile-photos/',
  '/uploads/profile-photos/',
];

export function resolveProfilePhotoUrl(profilePhoto) {
  if (typeof profilePhoto !== 'string' || !profilePhoto) return '';
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(profilePhoto)) return profilePhoto;
  const matchedPrefix = PROFILE_PHOTO_PATH_PREFIXES.find((prefix) =>
    profilePhoto.startsWith(prefix));
  if (!matchedPrefix) return profilePhoto;

  const origin = typeof window === 'undefined' ? 'http://localhost' : window.location.origin;
  const apiBase = new URL(api.defaults.baseURL || '/api', origin);
  const apiPath = apiBase.pathname.replace(/\/+$/, '') || '/api';
  const photoPath = matchedPrefix.startsWith('/api/')
    ? profilePhoto.slice('/api'.length)
    : profilePhoto;
  return new URL(`${apiPath}${photoPath}`, apiBase.origin).toString();
}
