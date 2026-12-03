import {
  cancelAppointment,
  completeAppointment,
  confirmAppointment,
  createAppointmentRequest,
  getBookableAvailability,
  getRelationshipAppointment,
  listRelationshipAppointments,
  rescheduleAppointment,
} from '../services/appointmentService.js';

function getUserId(request) {
  return request.user._id;
}

export async function listMenteeAppointments(request, response) {
  const appointments = await listRelationshipAppointments(getUserId(request), request.params.relationshipId, { role: 'MENTEE' });
  response.status(200).json({ appointments });
}

export async function getMenteeAvailability(request, response) {
  const availability = await getBookableAvailability(getUserId(request), request.params.relationshipId, request.query ?? {}, { role: 'MENTEE' });
  response.status(200).json({ availability });
}

export async function getMentorAvailability(request, response) {
  const availability = await getBookableAvailability(getUserId(request), request.params.relationshipId, request.query ?? {}, { role: 'MENTOR' });
  response.status(200).json({ availability });
}

export async function createMenteeAppointment(request, response) {
  const appointment = await createAppointmentRequest(getUserId(request), request.params.relationshipId, request.body ?? {});
  response.status(201).json({ appointment });
}

export async function getMenteeAppointment(request, response) {
  const appointment = await getRelationshipAppointment(
    getUserId(request),
    request.params.relationshipId,
    request.params.appointmentId,
    { role: 'MENTEE' },
  );
  response.status(200).json({ appointment });
}

export async function cancelMenteeAppointment(request, response) {
  const appointment = await cancelAppointment(
    getUserId(request),
    request.params.relationshipId,
    request.params.appointmentId,
    request.body ?? {},
  );
  response.status(200).json({ appointment });
}

export async function rescheduleMenteeAppointment(request, response) {
  const appointment = await rescheduleAppointment(
    getUserId(request),
    request.params.relationshipId,
    request.params.appointmentId,
    request.body ?? {},
  );
  response.status(201).json({ appointment });
}

export async function listMentorAppointments(request, response) {
  const appointments = await listRelationshipAppointments(getUserId(request), request.params.relationshipId, { role: 'MENTOR' });
  response.status(200).json({ appointments });
}

export async function getMentorAppointment(request, response) {
  const appointment = await getRelationshipAppointment(
    getUserId(request),
    request.params.relationshipId,
    request.params.appointmentId,
    { role: 'MENTOR' },
  );
  response.status(200).json({ appointment });
}

export async function confirmMentorAppointment(request, response) {
  const appointment = await confirmAppointment(
    getUserId(request),
    request.params.relationshipId,
    request.params.appointmentId,
  );
  response.status(200).json({ appointment });
}

export async function cancelMentorAppointment(request, response) {
  const appointment = await cancelAppointment(
    getUserId(request),
    request.params.relationshipId,
    request.params.appointmentId,
    request.body ?? {},
  );
  response.status(200).json({ appointment });
}

export async function completeMentorAppointment(request, response) {
  const appointment = await completeAppointment(
    getUserId(request),
    request.params.relationshipId,
    request.params.appointmentId,
  );
  response.status(200).json({ appointment });
}

export async function rescheduleMentorAppointment(request, response) {
  const appointment = await rescheduleAppointment(
    getUserId(request),
    request.params.relationshipId,
    request.params.appointmentId,
    request.body ?? {},
  );
  response.status(201).json({ appointment });
}
