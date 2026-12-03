import api from './api.js';

async function getData(response) {
  return response.data;
}

export async function getMenteeAppointments(relationshipId) {
  const response = await api.get(`/mentee/mentorship/${relationshipId}/appointments`);
  return getData(response);
}

export async function getMenteeAppointmentAvailability(relationshipId, params = {}) {
  const response = await api.get(`/mentee/mentorship/${relationshipId}/appointments/availability`, { params });
  return getData(response);
}

export async function createMenteeAppointment(relationshipId, payload) {
  const response = await api.post(`/mentee/mentorship/${relationshipId}/appointments`, payload);
  return getData(response);
}

export async function getMenteeAppointment(relationshipId, appointmentId) {
  const response = await api.get(`/mentee/mentorship/${relationshipId}/appointments/${appointmentId}`);
  return getData(response);
}

export async function cancelMenteeAppointment(relationshipId, appointmentId, payload) {
  const response = await api.patch(`/mentee/mentorship/${relationshipId}/appointments/${appointmentId}/cancel`, payload);
  return getData(response);
}

export async function rescheduleMenteeAppointment(relationshipId, appointmentId, payload) {
  const response = await api.patch(`/mentee/mentorship/${relationshipId}/appointments/${appointmentId}/reschedule`, payload);
  return getData(response);
}

export async function getMentorAppointments(relationshipId) {
  const response = await api.get(`/mentor/mentorship/${relationshipId}/appointments`);
  return getData(response);
}

export async function getMentorAppointmentAvailability(relationshipId, params = {}) {
  const response = await api.get(`/mentor/mentorship/${relationshipId}/appointments/availability`, { params });
  return getData(response);
}

export async function getMentorAppointment(relationshipId, appointmentId) {
  const response = await api.get(`/mentor/mentorship/${relationshipId}/appointments/${appointmentId}`);
  return getData(response);
}

export async function confirmMentorAppointment(relationshipId, appointmentId) {
  const response = await api.patch(`/mentor/mentorship/${relationshipId}/appointments/${appointmentId}/confirm`);
  return getData(response);
}

export async function cancelMentorAppointment(relationshipId, appointmentId, payload) {
  const response = await api.patch(`/mentor/mentorship/${relationshipId}/appointments/${appointmentId}/cancel`, payload);
  return getData(response);
}

export async function completeMentorAppointment(relationshipId, appointmentId) {
  const response = await api.patch(`/mentor/mentorship/${relationshipId}/appointments/${appointmentId}/complete`);
  return getData(response);
}

export async function rescheduleMentorAppointment(relationshipId, appointmentId, payload) {
  const response = await api.patch(`/mentor/mentorship/${relationshipId}/appointments/${appointmentId}/reschedule`, payload);
  return getData(response);
}
