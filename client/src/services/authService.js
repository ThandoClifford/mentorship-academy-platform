import api from './api.js';

export async function register({ firstName, lastName, email, password }) {
  const response = await api.post('/auth/register', {
    firstName,
    lastName,
    email,
    password,
  });
  return response.data;
}

export async function registerAdmin({
  firstName,
  lastName,
  email,
  password,
  invitationCode,
}) {
  const response = await api.post('/auth/admin-signup', {
    firstName,
    lastName,
    email,
    password,
    invitationCode,
  });
  return response.data;
}

export async function registerAdditionalAdmin({
  firstName,
  lastName,
  email,
  password,
  invitationCode,
}) {
  const response = await api.post('/auth/admin-signup/additional', {
    firstName,
    lastName,
    email,
    password,
    invitationCode,
  });
  return response.data;
}

export async function login({ email, password }) {
  const response = await api.post('/auth/login', { email, password });
  return response.data;
}

export async function getCurrentUser() {
  const response = await api.get('/auth/me');
  return response.data.user;
}
