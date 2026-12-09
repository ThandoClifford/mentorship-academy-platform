import mongoose from 'mongoose';
import Appointment, {
  ACTIVE_APPOINTMENT_STATUSES,
  APPOINTMENT_MEETING_PROVIDERS,
  APPOINTMENT_MEETING_TYPES,
  APPOINTMENT_STATUSES,
} from '../models/Appointment.js';
import MentorshipRelationship from '../models/MentorshipRelationship.js';
import MentorProfile from '../models/MentorProfile.js';
import User from '../models/User.js';
import ApiError from '../utils/ApiError.js';
import { createNotification } from './notificationService.js';
import {
  cancelTeamsCalendarEvent,
  createTeamsCalendarEvent,
  getMicrosoftOrganizerUserId,
  MicrosoftGraphCalendarError,
} from './microsoftGraphCalendarService.js';

const BOOKABLE_RELATIONSHIP_STATUSES = ['ACTIVE'];
const CANCELLABLE_STATUSES = ['REQUESTED', 'CONFIRMED'];
const RESCHEDULABLE_STATUSES = ['REQUESTED', 'CONFIRMED'];
const MIN_DURATION_MINUTES = 15;
const MAX_DURATION_MINUTES = 180;
const DEFAULT_DURATION_MINUTES = 60;
const CALENDAR_RETRY_LEASE_MS = 5 * 60 * 1000;

function toSafeUser(user) {
  if (!user) return null;
  return {
    id: user._id,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    role: user.role,
  };
}

function toId(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value._id) return String(value._id);
  return String(value);
}

function toSafeAppointment(appointment) {
  return {
    id: appointment._id,
    relationship: toId(appointment.relationship),
    cohort: appointment.cohort ? toId(appointment.cohort) : null,
    mentee: appointment.mentee?._id ? toSafeUser(appointment.mentee) : toId(appointment.mentee),
    mentor: appointment.mentor?._id ? toSafeUser(appointment.mentor) : toId(appointment.mentor),
    createdBy: appointment.createdBy?._id ? toSafeUser(appointment.createdBy) : toId(appointment.createdBy),
    updatedBy: appointment.updatedBy?._id ? toSafeUser(appointment.updatedBy) : toId(appointment.updatedBy),
    title: appointment.title,
    description: appointment.description || '',
    scheduledStart: appointment.scheduledStart,
    scheduledEnd: appointment.scheduledEnd,
    durationMinutes: appointment.durationMinutes,
    timezone: appointment.timezone,
    meetingType: appointment.meetingType,
    meetingProvider: appointment.meetingProvider || 'NONE',
    meetingLink: appointment.meetingLink || '',
    location: appointment.location || '',
    status: appointment.status,
    requestedAt: appointment.requestedAt,
    confirmedAt: appointment.confirmedAt,
    cancelledAt: appointment.cancelledAt,
    cancellationReason: appointment.cancellationReason || '',
    cancelledBy: appointment.cancelledBy?._id ? toSafeUser(appointment.cancelledBy) : toId(appointment.cancelledBy),
    completedAt: appointment.completedAt,
    rescheduledFrom: appointment.rescheduledFrom ? toId(appointment.rescheduledFrom) : null,
    rescheduledTo: appointment.rescheduledTo ? toId(appointment.rescheduledTo) : null,
    createdAt: appointment.createdAt,
    updatedAt: appointment.updatedAt,
  };
}

function assertObjectId(id, label) {
  if (!mongoose.isValidObjectId(id)) {
    throw new ApiError(400, `Invalid ${label}.`);
  }
}

function parseRequiredDate(value, field, label) {
  if (!value) {
    throw new ApiError(400, `${label} is required.`, { [field]: `${label} is required.` });
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ApiError(400, `${label} must be a valid date.`, { [field]: `${label} must be a valid date.` });
  }
  return date;
}

function parseDurationMinutes(payload, scheduledStart, scheduledEnd) {
  const raw = payload?.durationMinutes;
  let durationMinutes = raw === undefined || raw === null || raw === ''
    ? Math.round((scheduledEnd.getTime() - scheduledStart.getTime()) / 60000)
    : Number(raw);

  if (!Number.isInteger(durationMinutes)) {
    throw new ApiError(400, 'Duration must be a whole number of minutes.', {
      durationMinutes: 'Duration must be a whole number of minutes.',
    });
  }
  if (durationMinutes < MIN_DURATION_MINUTES || durationMinutes > MAX_DURATION_MINUTES) {
    throw new ApiError(400, `Duration must be between ${MIN_DURATION_MINUTES} and ${MAX_DURATION_MINUTES} minutes.`, {
      durationMinutes: `Duration must be between ${MIN_DURATION_MINUTES} and ${MAX_DURATION_MINUTES} minutes.`,
    });
  }

  const expectedEnd = new Date(scheduledStart.getTime() + durationMinutes * 60000);
  if (expectedEnd.getTime() !== scheduledEnd.getTime()) {
    throw new ApiError(400, 'scheduledEnd must match scheduledStart plus durationMinutes.', {
      scheduledEnd: 'Scheduled end must match the selected duration.',
    });
  }

  return durationMinutes;
}

function normalizeMeeting(payload) {
  const meetingType = typeof payload?.meetingType === 'string' ? payload.meetingType.trim().toUpperCase() : '';
  if (!APPOINTMENT_MEETING_TYPES.includes(meetingType)) {
    throw new ApiError(400, 'Meeting type is invalid.', {
      meetingType: 'Select a valid meeting type.',
    });
  }

  const rawProvider = typeof payload?.meetingProvider === 'string' ? payload.meetingProvider.trim().toUpperCase() : '';
  const meetingProvider = rawProvider || 'NONE';
  if (!APPOINTMENT_MEETING_PROVIDERS.includes(meetingProvider)) {
    throw new ApiError(400, 'Meeting provider is invalid.', {
      meetingProvider: 'Select a valid meeting provider.',
    });
  }

  const meetingLink = typeof payload?.meetingLink === 'string' ? payload.meetingLink.trim() : '';
  const location = typeof payload?.location === 'string' ? payload.location.trim() : '';

  if (meetingLink.length > 2048) {
    throw new ApiError(400, 'Meeting link is too long.', { meetingLink: 'Meeting link is too long.' });
  }
  if (location.length > 500) {
    throw new ApiError(400, 'Location is too long.', { location: 'Location is too long.' });
  }

  if (meetingType === 'VIRTUAL') {
    if (!meetingLink && meetingProvider !== 'TEAMS') {
      throw new ApiError(400, 'A meeting link is required for virtual appointments.', {
        meetingLink: 'Provide a meeting link for virtual appointments.',
      });
    }
    if (!meetingLink && meetingProvider === 'TEAMS') {
      return { meetingType, meetingProvider, meetingLink: '', location: '' };
    }
    let url;
    try {
      url = new URL(meetingLink);
    } catch {
      throw new ApiError(400, 'Meeting link must be a valid URL.', {
        meetingLink: 'Provide a valid meeting link URL.',
      });
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw new ApiError(400, 'Meeting link must use http or https.', {
        meetingLink: 'Meeting link must start with http:// or https://.',
      });
    }
  }

  if (meetingType === 'IN_PERSON' && !location) {
    throw new ApiError(400, 'A location is required for in-person appointments.', {
      location: 'Provide a location for in-person appointments.',
    });
  }

  return {
    meetingType,
    meetingProvider: meetingType === 'VIRTUAL' ? meetingProvider : 'NONE',
    meetingLink: meetingType === 'VIRTUAL' && meetingProvider !== 'TEAMS' ? meetingLink : '',
    location: meetingType === 'IN_PERSON' ? location : '',
  };
}

function getZonedParts(date, timeZone) {
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'long',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    throw new ApiError(400, 'Timezone is invalid.', { timezone: 'Provide a valid IANA timezone.' });
  }

  const parts = formatter.formatToParts(date);
  const map = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  const weekday = String(map.weekday || '').toUpperCase();
  const hour = String(map.hour || '00').padStart(2, '0');
  const minute = String(map.minute || '00').padStart(2, '0');
  return {
    weekday,
    year: map.year,
    month: map.month,
    day: map.day,
    time: `${hour}:${minute}`,
  };
}

function isTimeWithinSlot(time, slot) {
  return time >= slot.start && time < slot.end;
}

function isWithinAvailability(availability, scheduledStart, scheduledEnd) {
  const days = Array.isArray(availability?.days) ? availability.days : [];
  const slots = Array.isArray(availability?.timeSlots) ? availability.timeSlots : [];
  const timeZone = typeof availability?.timeZone === 'string' && availability.timeZone.trim()
    ? availability.timeZone.trim()
    : null;

  if (!timeZone || days.length === 0 || slots.length === 0) {
    return { ok: false, reason: 'Mentor availability is not configured for booking.' };
  }

  const startParts = getZonedParts(scheduledStart, timeZone);
  const endParts = getZonedParts(scheduledEnd, timeZone);
  const sameLocalDay = startParts.year === endParts.year
    && startParts.month === endParts.month
    && startParts.day === endParts.day;

  if (!sameLocalDay) {
    return { ok: false, reason: 'Appointments must start and end on the same day in the mentor availability timezone.' };
  }
  if (!days.includes(startParts.weekday)) {
    return { ok: false, reason: 'The selected day is outside the mentor availability.' };
  }

  const matchingSlot = slots.find((slot) => (
    startParts.time >= slot.start && endParts.time <= slot.end && slot.end > slot.start
  ));

  if (!matchingSlot) {
    return { ok: false, reason: 'The selected time is outside the mentor availability slots.' };
  }

  return { ok: true, timeZone, startParts, endParts };
}

async function getAuthorizedRelationship(userId, relationshipId, { role }) {
  assertObjectId(relationshipId, 'relationship ID');
  const relationship = await MentorshipRelationship.findById(relationshipId).lean();
  if (!relationship) {
    throw new ApiError(404, 'Mentorship relationship not found.');
  }

  const userIdStr = String(userId);
  if (role === 'MENTEE' && String(relationship.mentee) !== userIdStr) {
    throw new ApiError(403, 'You are not authorized to access appointments for this relationship.');
  }
  if (role === 'MENTOR' && String(relationship.mentor) !== userIdStr) {
    throw new ApiError(403, 'You are not authorized to access appointments for this relationship.');
  }
  if (role !== 'MENTEE' && role !== 'MENTOR') {
    const isParticipant = String(relationship.mentee) === userIdStr || String(relationship.mentor) === userIdStr;
    if (!isParticipant) {
      throw new ApiError(403, 'You are not authorized to access appointments for this relationship.');
    }
  }

  return relationship;
}

async function assertBookableRelationship(relationship) {
  if (!BOOKABLE_RELATIONSHIP_STATUSES.includes(relationship.status)) {
    throw new ApiError(409, 'Appointments can only be scheduled for active mentorship relationships.', {
      relationship: 'Only active mentorship relationships can book appointments.',
    });
  }
  if (relationship.adminApprovalStatus === 'PENDING' || relationship.adminApprovalStatus === 'REJECTED') {
    throw new ApiError(409, 'This mentorship relationship is not approved for scheduling.', {
      relationship: 'The mentorship relationship must be approved before scheduling.',
    });
  }
}

async function assertNoOverlap({ mentorId, menteeId, scheduledStart, scheduledEnd, excludeAppointmentId = null }) {
  const overlapFilter = {
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
    scheduledStart: { $lt: scheduledEnd },
    scheduledEnd: { $gt: scheduledStart },
  };
  if (excludeAppointmentId) {
    overlapFilter._id = { $ne: excludeAppointmentId };
  }

  const [mentorConflict, menteeConflict] = await Promise.all([
    Appointment.findOne({ ...overlapFilter, mentor: mentorId }).select('_id').lean(),
    Appointment.findOne({ ...overlapFilter, mentee: menteeId }).select('_id').lean(),
  ]);

  if (mentorConflict) {
    throw new ApiError(409, 'The selected time overlaps an existing mentor appointment.', {
      scheduledStart: 'The mentor already has an appointment during this time.',
    });
  }
  if (menteeConflict) {
    throw new ApiError(409, 'The selected time overlaps an existing mentee appointment.', {
      scheduledStart: 'You already have an appointment during this time.',
    });
  }
}

async function getMentorAvailability(mentorId) {
  const profile = await MentorProfile.findOne({ user: mentorId })
    .select('availability')
    .lean();
  return profile?.availability || null;
}

function getAppointmentParticipantRole(appointment, userId) {
  const userIdStr = String(userId);
  if (String(appointment.mentee) === userIdStr) return 'MENTEE';
  if (String(appointment.mentor) === userIdStr) return 'MENTOR';
  return null;
}

async function getAppointmentForParticipant(userId, relationshipId, appointmentId, { role }) {
  assertObjectId(appointmentId, 'appointment ID');
  const relationship = await getAuthorizedRelationship(userId, relationshipId, { role });
  const appointment = await Appointment.findOne({ _id: appointmentId, relationship: relationshipId });
  if (!appointment) {
    throw new ApiError(404, 'Appointment not found.');
  }
  return { appointment, relationship };
}

function assertFutureDate(date, field, message) {
  if (date.getTime() <= Date.now()) {
    throw new ApiError(400, message, { [field]: message });
  }
}

async function notifyAppointment(appointment, { recipient, type, title, message }) {
  await createNotification({
    recipient,
    type,
    title,
    message,
    relatedEntityType: 'APPOINTMENT',
    relatedEntityId: appointment._id,
  });
}

function isTeamsAppointment(appointment) {
  return appointment?.meetingType === 'VIRTUAL' && appointment?.meetingProvider === 'TEAMS';
}

function getSafeCalendarErrorCode(error) {
  return error instanceof MicrosoftGraphCalendarError
    ? error.code
    : 'MICROSOFT_GRAPH_REQUEST_FAILED';
}

async function syncConfirmedTeamsAppointment(appointmentId) {
  const appointment = await Appointment.findById(appointmentId);
  if (!appointment || appointment.status !== 'CONFIRMED' || !isTeamsAppointment(appointment)) {
    return appointment;
  }
  if (appointment.calendarIntegration?.graphEventId) return appointment;

  const retryBefore = new Date(Date.now() - CALENDAR_RETRY_LEASE_MS);
  const claim = await Appointment.findOneAndUpdate(
    {
      _id: appointmentId,
      status: 'CONFIRMED',
      meetingType: 'VIRTUAL',
      meetingProvider: 'TEAMS',
      'calendarIntegration.graphEventId': { $in: ['', null] },
      $or: [
        { 'calendarIntegration.syncStatus': { $in: ['PENDING', 'FAILED'] } },
        {
          'calendarIntegration.syncStatus': 'SYNCING',
          'calendarIntegration.lastAttemptedAt': { $lt: retryBefore },
        },
      ],
    },
    {
      $set: {
        'calendarIntegration.syncStatus': 'SYNCING',
        'calendarIntegration.lastAttemptedAt': new Date(),
        'calendarIntegration.lastErrorCode': '',
      },
    },
    { new: true },
  );
  if (!claim) return Appointment.findById(appointmentId);

  try {
    const [mentor, mentee] = await Promise.all([
      User.findById(claim.mentor).select('email').lean(),
      User.findById(claim.mentee).select('email').lean(),
    ]);
    if (!mentor || !mentee) {
      throw new MicrosoftGraphCalendarError('APPOINTMENT_ATTENDEE_UNAVAILABLE');
    }
    const event = await createTeamsCalendarEvent({ appointment: claim, mentor, mentee });
    await Appointment.updateOne(
      { _id: appointmentId, 'calendarIntegration.syncStatus': 'SYNCING' },
      {
        $set: {
          meetingLink: event.joinUrl,
          'calendarIntegration.graphEventId': event.eventId,
          'calendarIntegration.teamsMeetingId': event.meetingId,
          'calendarIntegration.organizerUserId': event.organizerUserId,
          'calendarIntegration.syncStatus': 'SYNCED',
          'calendarIntegration.lastSyncedAt': new Date(),
          'calendarIntegration.lastErrorCode': '',
        },
      },
    );
    const syncedAppointment = await Appointment.findById(appointmentId);
    if (syncedAppointment && ['CANCELLED', 'RESCHEDULED'].includes(syncedAppointment.status)) {
      await cancelTeamsEventForAppointment(appointmentId);
    }
    return syncedAppointment;
  } catch (error) {
    await Appointment.updateOne(
      { _id: appointmentId, 'calendarIntegration.syncStatus': 'SYNCING' },
      {
        $set: {
          'calendarIntegration.syncStatus': 'FAILED',
          'calendarIntegration.lastErrorCode': getSafeCalendarErrorCode(error),
        },
      },
    );
    return Appointment.findById(appointmentId);
  }
}

async function cancelTeamsEventForAppointment(appointmentId) {
  const appointment = await Appointment.findById(appointmentId);
  const integration = appointment?.calendarIntegration;
  if (!integration?.graphEventId || integration.syncStatus === 'CANCELLED') return appointment;

  const retryBefore = new Date(Date.now() - CALENDAR_RETRY_LEASE_MS);
  const claim = await Appointment.findOneAndUpdate(
    {
      _id: appointmentId,
      'calendarIntegration.graphEventId': integration.graphEventId,
      $or: [
        { 'calendarIntegration.syncStatus': { $in: ['SYNCED', 'CANCEL_PENDING', 'CANCEL_FAILED'] } },
        {
          'calendarIntegration.syncStatus': 'CANCELING',
          'calendarIntegration.lastAttemptedAt': { $lt: retryBefore },
        },
      ],
    },
    {
      $set: {
        'calendarIntegration.syncStatus': 'CANCELING',
        'calendarIntegration.lastAttemptedAt': new Date(),
        'calendarIntegration.lastErrorCode': '',
      },
    },
    { new: true },
  );
  if (!claim) return Appointment.findById(appointmentId);

  try {
    await cancelTeamsCalendarEvent({
      eventId: claim.calendarIntegration.graphEventId,
      organizerUserId: claim.calendarIntegration.organizerUserId || getMicrosoftOrganizerUserId(),
    });
    await Appointment.updateOne(
      { _id: appointmentId, 'calendarIntegration.syncStatus': 'CANCELING' },
      {
        $set: {
          'calendarIntegration.syncStatus': 'CANCELLED',
          'calendarIntegration.lastSyncedAt': new Date(),
          'calendarIntegration.lastErrorCode': '',
        },
      },
    );
  } catch (error) {
    await Appointment.updateOne(
      { _id: appointmentId, 'calendarIntegration.syncStatus': 'CANCELING' },
      {
        $set: {
          'calendarIntegration.syncStatus': 'CANCEL_FAILED',
          'calendarIntegration.lastErrorCode': getSafeCalendarErrorCode(error),
        },
      },
    );
  }
  return Appointment.findById(appointmentId);
}

function formatAppointmentWindow(appointment) {
  return new Date(appointment.scheduledStart).toISOString();
}

export async function createAppointmentRequest(menteeId, relationshipId, payload) {
  const relationship = await getAuthorizedRelationship(menteeId, relationshipId, { role: 'MENTEE' });
  await assertBookableRelationship(relationship);

  const title = typeof payload?.title === 'string' ? payload.title.trim() : '';
  if (!title) {
    throw new ApiError(400, 'Appointment title is required.', { title: 'Title is required.' });
  }
  if (title.length > 200) {
    throw new ApiError(400, 'Appointment title is too long.', { title: 'Title must be 200 characters or fewer.' });
  }

  const description = typeof payload?.description === 'string' ? payload.description.trim() : '';
  if (description.length > 2000) {
    throw new ApiError(400, 'Description is too long.', { description: 'Description must be 2000 characters or fewer.' });
  }

  const scheduledStart = parseRequiredDate(payload?.scheduledStart, 'scheduledStart', 'Scheduled start');
  const rawDuration = payload?.durationMinutes;
  const hasDuration = !(rawDuration === undefined || rawDuration === null || rawDuration === '');
  const durationFromPayload = hasDuration ? Number(rawDuration) : null;
  let scheduledEnd;
  if (payload?.scheduledEnd) {
    scheduledEnd = parseRequiredDate(payload.scheduledEnd, 'scheduledEnd', 'Scheduled end');
  } else if (hasDuration && Number.isInteger(durationFromPayload)) {
    scheduledEnd = new Date(scheduledStart.getTime() + durationFromPayload * 60000);
  } else {
    scheduledEnd = new Date(scheduledStart.getTime() + DEFAULT_DURATION_MINUTES * 60000);
  }

  if (scheduledEnd <= scheduledStart) {
    throw new ApiError(400, 'Scheduled end must be after scheduled start.', {
      scheduledEnd: 'Scheduled end must be after scheduled start.',
    });
  }

  const durationMinutes = parseDurationMinutes({ durationMinutes: hasDuration ? rawDuration : Math.round((scheduledEnd.getTime() - scheduledStart.getTime()) / 60000) }, scheduledStart, scheduledEnd);
  assertFutureDate(scheduledStart, 'scheduledStart', 'Appointments cannot be scheduled in the past.');

  const meeting = normalizeMeeting(payload);
  const timezone = typeof payload?.timezone === 'string' && payload.timezone.trim()
    ? payload.timezone.trim()
    : null;

  const mentorAvailability = await getMentorAvailability(relationship.mentor);
  const availability = isWithinAvailability(mentorAvailability, scheduledStart, scheduledEnd);
  if (!availability.ok) {
    throw new ApiError(400, availability.reason, { scheduledStart: availability.reason });
  }

  const requestTimezone = timezone || availability.timeZone;
  if (timezone) {
    // Validate provided timezone format.
    getZonedParts(scheduledStart, requestTimezone);
  }

  await assertNoOverlap({
    mentorId: relationship.mentor,
    menteeId: relationship.mentee,
    scheduledStart,
    scheduledEnd,
  });

  const duplicate = await Appointment.findOne({
    relationship: relationship._id,
    scheduledStart,
    scheduledEnd,
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
  }).select('_id').lean();
  if (duplicate) {
    throw new ApiError(409, 'A similar active appointment already exists for this time.', {
      scheduledStart: 'An appointment for this time already exists.',
    });
  }

  const appointment = await Appointment.create({
    relationship: relationship._id,
    cohort: relationship.cohort || null,
    mentee: relationship.mentee,
    mentor: relationship.mentor,
    createdBy: menteeId,
    updatedBy: menteeId,
    title,
    description,
    scheduledStart,
    scheduledEnd,
    durationMinutes,
    timezone: requestTimezone,
    ...meeting,
    status: 'REQUESTED',
    requestedAt: new Date(),
  });

  await appointment.populate([
    { path: 'mentee', select: 'firstName lastName email role' },
    { path: 'mentor', select: 'firstName lastName email role' },
    { path: 'createdBy', select: 'firstName lastName email role' },
  ]);

  const menteeName = appointment.mentee
    ? `${appointment.mentee.firstName || ''} ${appointment.mentee.lastName || ''}`.trim() || 'A mentee'
    : 'A mentee';
  await notifyAppointment(appointment, {
    recipient: relationship.mentor,
    type: 'APPOINTMENT_REQUESTED',
    title: 'New appointment request',
    message: `${menteeName} requested an appointment: ${appointment.title}.`,
  });

  return toSafeAppointment(appointment);
}

export async function listRelationshipAppointments(userId, relationshipId, { role }) {
  await getAuthorizedRelationship(userId, relationshipId, { role });
  const appointments = await Appointment.find({ relationship: relationshipId })
    .sort({ scheduledStart: -1, createdAt: -1 })
    .populate([
      { path: 'mentee', select: 'firstName lastName email role' },
      { path: 'mentor', select: 'firstName lastName email role' },
      { path: 'createdBy', select: 'firstName lastName email role' },
      { path: 'updatedBy', select: 'firstName lastName email role' },
      { path: 'cancelledBy', select: 'firstName lastName email role' },
    ])
    .lean();
  return appointments.map(toSafeAppointment);
}

export async function getRelationshipAppointment(userId, relationshipId, appointmentId, { role }) {
  const { appointment } = await getAppointmentForParticipant(userId, relationshipId, appointmentId, { role });
  await appointment.populate([
    { path: 'mentee', select: 'firstName lastName email role' },
    { path: 'mentor', select: 'firstName lastName email role' },
    { path: 'createdBy', select: 'firstName lastName email role' },
    { path: 'updatedBy', select: 'firstName lastName email role' },
    { path: 'cancelledBy', select: 'firstName lastName email role' },
  ]);
  return toSafeAppointment(appointment);
}

export async function confirmAppointment(mentorId, relationshipId, appointmentId) {
  let { appointment } = await getAppointmentForParticipant(mentorId, relationshipId, appointmentId, { role: 'MENTOR' });

  if (appointment.status !== 'REQUESTED') {
    if (appointment.status === 'CONFIRMED' && isTeamsAppointment(appointment)) {
      appointment = await syncConfirmedTeamsAppointment(appointment._id) || appointment;
      await appointment.populate([
        { path: 'mentee', select: 'firstName lastName email role' },
        { path: 'mentor', select: 'firstName lastName email role' },
        { path: 'createdBy', select: 'firstName lastName email role' },
        { path: 'updatedBy', select: 'firstName lastName email role' },
      ]);
      return toSafeAppointment(appointment);
    }
    throw new ApiError(400, `Cannot confirm an appointment with status ${appointment.status}.`, {
      status: 'Only requested appointments can be confirmed.',
    });
  }
  assertFutureDate(appointment.scheduledStart, 'scheduledStart', 'Past appointments cannot be confirmed.');

  await assertNoOverlap({
    mentorId: appointment.mentor,
    menteeId: appointment.mentee,
    scheduledStart: appointment.scheduledStart,
    scheduledEnd: appointment.scheduledEnd,
    excludeAppointmentId: appointment._id,
  });

  const confirmationUpdate = {
    status: 'CONFIRMED',
    confirmedAt: new Date(),
    updatedBy: mentorId,
  };
  if (isTeamsAppointment(appointment)) {
    confirmationUpdate['calendarIntegration.syncStatus'] = 'PENDING';
    confirmationUpdate['calendarIntegration.lastErrorCode'] = '';
  }
  const confirmedAppointment = await Appointment.findOneAndUpdate(
    { _id: appointment._id, status: 'REQUESTED' },
    { $set: confirmationUpdate },
    { new: true, runValidators: true },
  );
  if (!confirmedAppointment) {
    const currentAppointment = await Appointment.findById(appointment._id);
    if (currentAppointment?.status === 'CONFIRMED' && isTeamsAppointment(currentAppointment)) {
      appointment = await syncConfirmedTeamsAppointment(currentAppointment._id) || currentAppointment;
      await appointment.populate([
        { path: 'mentee', select: 'firstName lastName email role' },
        { path: 'mentor', select: 'firstName lastName email role' },
        { path: 'createdBy', select: 'firstName lastName email role' },
        { path: 'updatedBy', select: 'firstName lastName email role' },
      ]);
      return toSafeAppointment(appointment);
    }
    throw new ApiError(400, `Cannot confirm an appointment with status ${currentAppointment?.status || 'UNKNOWN'}.`, {
      status: 'Only requested appointments can be confirmed.',
    });
  }
  appointment = confirmedAppointment;

  if (isTeamsAppointment(appointment)) {
    appointment = await syncConfirmedTeamsAppointment(appointment._id) || appointment;
  }

  await appointment.populate([
    { path: 'mentee', select: 'firstName lastName email role' },
    { path: 'mentor', select: 'firstName lastName email role' },
    { path: 'createdBy', select: 'firstName lastName email role' },
    { path: 'updatedBy', select: 'firstName lastName email role' },
  ]);

  await notifyAppointment(appointment, {
    recipient: appointment.mentee._id || appointment.mentee,
    type: 'APPOINTMENT_CONFIRMED',
    title: 'Appointment confirmed',
    message: `Your appointment "${appointment.title}" was confirmed.`,
  });

  return toSafeAppointment(appointment);
}

export async function cancelAppointment(userId, relationshipId, appointmentId, payload) {
  const { appointment } = await getAppointmentForParticipant(userId, relationshipId, appointmentId, { role: null });
  const role = getAppointmentParticipantRole(appointment, userId);
  if (!role) {
    throw new ApiError(403, 'You are not authorized to cancel this appointment.');
  }

  const integrationStatus = appointment.calendarIntegration?.syncStatus;
  const canRetryCalendarCancellation = ['CANCEL_PENDING', 'CANCEL_FAILED', 'CANCELING'].includes(integrationStatus);
  if (
    ['CANCELLED', 'RESCHEDULED'].includes(appointment.status)
    && appointment.calendarIntegration?.graphEventId
    && canRetryCalendarCancellation
    && (appointment.status === 'RESCHEDULED' || String(appointment.cancelledBy) === String(userId))
  ) {
    const retried = await cancelTeamsEventForAppointment(appointment._id);
    if (retried) {
      await retried.populate([
        { path: 'mentee', select: 'firstName lastName email role' },
        { path: 'mentor', select: 'firstName lastName email role' },
        { path: 'createdBy', select: 'firstName lastName email role' },
        { path: 'updatedBy', select: 'firstName lastName email role' },
        { path: 'cancelledBy', select: 'firstName lastName email role' },
      ]);
      return toSafeAppointment(retried);
    }
  }

  if (!CANCELLABLE_STATUSES.includes(appointment.status)) {
    throw new ApiError(400, `Cannot cancel an appointment with status ${appointment.status}.`, {
      status: 'Only requested or confirmed appointments can be cancelled.',
    });
  }
  assertFutureDate(appointment.scheduledStart, 'scheduledStart', 'Past appointments cannot be cancelled.');

  const cancellationReason = typeof payload?.cancellationReason === 'string'
    ? payload.cancellationReason.trim()
    : '';
  if (!cancellationReason) {
    throw new ApiError(400, 'Cancellation reason is required.', {
      cancellationReason: 'Please provide a cancellation reason.',
    });
  }
  if (cancellationReason.length > 1000) {
    throw new ApiError(400, 'Cancellation reason is too long.', {
      cancellationReason: 'Cancellation reason must be 1000 characters or fewer.',
    });
  }

  appointment.status = 'CANCELLED';
  appointment.cancellationReason = cancellationReason;
  appointment.cancelledBy = userId;
  appointment.cancelledAt = new Date();
  appointment.updatedBy = userId;
  await appointment.save();

  await cancelTeamsEventForAppointment(appointment._id);
  const updatedAppointment = await Appointment.findById(appointment._id);

  await updatedAppointment.populate([
    { path: 'mentee', select: 'firstName lastName email role' },
    { path: 'mentor', select: 'firstName lastName email role' },
    { path: 'createdBy', select: 'firstName lastName email role' },
    { path: 'updatedBy', select: 'firstName lastName email role' },
    { path: 'cancelledBy', select: 'firstName lastName email role' },
  ]);

  const recipient = role === 'MENTEE' ? updatedAppointment.mentor._id || updatedAppointment.mentor : updatedAppointment.mentee._id || updatedAppointment.mentee;
  await notifyAppointment(updatedAppointment, {
    recipient,
    type: 'APPOINTMENT_CANCELLED',
    title: 'Appointment cancelled',
    message: `The appointment "${updatedAppointment.title}" was cancelled.`,
  });

  return toSafeAppointment(updatedAppointment);
}

export async function completeAppointment(userId, relationshipId, appointmentId) {
  const { appointment } = await getAppointmentForParticipant(userId, relationshipId, appointmentId, { role: 'MENTOR' });

  if (String(appointment.mentor) !== String(userId)) {
    throw new ApiError(403, 'Only the assigned mentor can complete this appointment.');
  }

  if (appointment.status !== 'CONFIRMED') {
    throw new ApiError(400, `Cannot complete an appointment with status ${appointment.status}.`, {
      status: 'Only confirmed appointments can be completed.',
    });
  }

  appointment.status = 'COMPLETED';
  appointment.completedAt = new Date();
  appointment.updatedBy = userId;
  await appointment.save();

  await appointment.populate([
    { path: 'mentee', select: 'firstName lastName email role' },
    { path: 'mentor', select: 'firstName lastName email role' },
    { path: 'createdBy', select: 'firstName lastName email role' },
    { path: 'updatedBy', select: 'firstName lastName email role' },
  ]);

  await notifyAppointment(appointment, {
    recipient: appointment.mentee._id || appointment.mentee,
    type: 'APPOINTMENT_COMPLETED',
    title: 'Appointment completed',
    message: `The appointment "${appointment.title}" was marked as completed.`,
  });

  return toSafeAppointment(appointment);
}

export async function rescheduleAppointment(userId, relationshipId, appointmentId, payload) {
  const { appointment, relationship } = await getAppointmentForParticipant(userId, relationshipId, appointmentId, { role: null });
  const role = getAppointmentParticipantRole(appointment, userId);
  if (!role) {
    throw new ApiError(403, 'You are not authorized to reschedule this appointment.');
  }

  if (!RESCHEDULABLE_STATUSES.includes(appointment.status)) {
    throw new ApiError(400, `Cannot reschedule an appointment with status ${appointment.status}.`, {
      status: 'Only requested or confirmed appointments can be rescheduled.',
    });
  }
  assertFutureDate(appointment.scheduledStart, 'scheduledStart', 'Past appointments cannot be rescheduled.');
  if (appointment.rescheduledTo) {
    throw new ApiError(409, 'This appointment has already been rescheduled.', {
      status: 'This appointment has already been rescheduled.',
    });
  }

  await assertBookableRelationship(relationship);

  const replacementPayload = {
    ...payload,
    title: payload?.title ?? appointment.title,
    description: payload?.description ?? appointment.description,
    timezone: payload?.timezone ?? appointment.timezone,
    meetingType: payload?.meetingType ?? appointment.meetingType,
    meetingProvider: payload?.meetingProvider ?? appointment.meetingProvider,
    meetingLink: payload?.meetingLink ?? appointment.meetingLink,
    location: payload?.location ?? appointment.location,
    durationMinutes: payload?.durationMinutes,
  };

  const title = typeof replacementPayload.title === 'string' ? replacementPayload.title.trim() : '';
  if (!title) {
    throw new ApiError(400, 'Appointment title is required.', { title: 'Title is required.' });
  }

  const description = typeof replacementPayload.description === 'string' ? replacementPayload.description.trim() : '';
  const scheduledStart = parseRequiredDate(replacementPayload.scheduledStart, 'scheduledStart', 'Scheduled start');
  const rawDuration = replacementPayload.durationMinutes;
  const hasDuration = !(rawDuration === undefined || rawDuration === null || rawDuration === '');
  const durationFromPayload = hasDuration ? Number(rawDuration) : null;
  let scheduledEnd;
  if (replacementPayload.scheduledEnd) {
    scheduledEnd = parseRequiredDate(replacementPayload.scheduledEnd, 'scheduledEnd', 'Scheduled end');
  } else if (hasDuration && Number.isInteger(durationFromPayload)) {
    scheduledEnd = new Date(scheduledStart.getTime() + durationFromPayload * 60000);
  } else {
    scheduledEnd = new Date(scheduledStart.getTime() + (appointment.durationMinutes || DEFAULT_DURATION_MINUTES) * 60000);
  }

  if (scheduledEnd <= scheduledStart) {
    throw new ApiError(400, 'Scheduled end must be after scheduled start.', {
      scheduledEnd: 'Scheduled end must be after scheduled start.',
    });
  }
  const durationMinutes = parseDurationMinutes({ durationMinutes: hasDuration ? rawDuration : Math.round((scheduledEnd.getTime() - scheduledStart.getTime()) / 60000) }, scheduledStart, scheduledEnd);
  assertFutureDate(scheduledStart, 'scheduledStart', 'Appointments cannot be rescheduled into the past.');

  const meeting = normalizeMeeting(replacementPayload);
  const mentorAvailability = await getMentorAvailability(relationship.mentor);
  const availability = isWithinAvailability(mentorAvailability, scheduledStart, scheduledEnd);
  if (!availability.ok) {
    throw new ApiError(400, availability.reason, { scheduledStart: availability.reason });
  }
  const requestTimezone = typeof replacementPayload.timezone === 'string' && replacementPayload.timezone.trim()
    ? replacementPayload.timezone.trim()
    : availability.timeZone;
  getZonedParts(scheduledStart, requestTimezone);

  await assertNoOverlap({
    mentorId: relationship.mentor,
    menteeId: relationship.mentee,
    scheduledStart,
    scheduledEnd,
    excludeAppointmentId: appointment._id,
  });

  let replacement;
  const createReplacementPayload = {
    relationship: appointment.relationship,
    cohort: appointment.cohort || null,
    mentee: appointment.mentee,
    mentor: appointment.mentor,
    createdBy: userId,
    updatedBy: userId,
    title,
    description,
    scheduledStart,
    scheduledEnd,
    durationMinutes,
    timezone: requestTimezone,
    ...meeting,
    status: 'REQUESTED',
    requestedAt: new Date(),
    rescheduledFrom: appointment._id,
  };

  const session = await mongoose.startSession();
  let usedTransaction = false;
  try {
    await session.withTransaction(async () => {
      usedTransaction = true;
      const current = await Appointment.findById(appointment._id).session(session);
      if (!current) {
        throw new ApiError(404, 'Appointment not found.');
      }
      if (!RESCHEDULABLE_STATUSES.includes(current.status)) {
        throw new ApiError(400, `Cannot reschedule an appointment with status ${current.status}.`);
      }
      if (current.rescheduledTo) {
        throw new ApiError(409, 'This appointment has already been rescheduled.');
      }

      const [created] = await Appointment.create([createReplacementPayload], { session });
      current.status = 'RESCHEDULED';
      current.rescheduledTo = created._id;
      current.updatedBy = userId;
      await current.save({ session });
      replacement = created;
    });
  } catch (error) {
    const unsupportedTransaction = error?.code === 20 || /Transaction numbers are only allowed/i.test(error?.message || '');
    if (!unsupportedTransaction) {
      throw error;
    }

    const current = await Appointment.findById(appointment._id);
    if (!current) {
      throw new ApiError(404, 'Appointment not found.');
    }
    if (!RESCHEDULABLE_STATUSES.includes(current.status)) {
      throw new ApiError(400, `Cannot reschedule an appointment with status ${current.status}.`);
    }
    if (current.rescheduledTo) {
      throw new ApiError(409, 'This appointment has already been rescheduled.');
    }

    replacement = await Appointment.create(createReplacementPayload);
    const updated = await Appointment.updateOne(
      { _id: current._id, status: { $in: RESCHEDULABLE_STATUSES }, rescheduledTo: null },
      { $set: { status: 'RESCHEDULED', rescheduledTo: replacement._id, updatedBy: userId } },
    );
    if (updated.modifiedCount !== 1) {
      await Appointment.deleteOne({ _id: replacement._id }).catch(() => {});
      throw new ApiError(409, 'This appointment could not be rescheduled. Please retry.');
    }
  } finally {
    await session.endSession();
  }

    await cancelTeamsEventForAppointment(appointment._id);

  await replacement.populate([
    { path: 'mentee', select: 'firstName lastName email role' },
    { path: 'mentor', select: 'firstName lastName email role' },
    { path: 'createdBy', select: 'firstName lastName email role' },
    { path: 'updatedBy', select: 'firstName lastName email role' },
  ]);

  const recipient = role === 'MENTEE' ? relationship.mentor : relationship.mentee;
  await notifyAppointment(replacement, {
    recipient,
    type: 'APPOINTMENT_RESCHEDULED',
    title: 'Appointment rescheduled',
    message: `Appointment "${appointment.title}" was rescheduled and requires confirmation.`,
  });

  return toSafeAppointment(replacement);
}

function getTimeZoneOffsetMinutes(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const map = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  const asUTC = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    Number(map.hour),
    Number(map.minute),
    Number(map.second),
  );
  return (asUTC - date.getTime()) / 60000;
}

function zonedTimeToUtc({ year, month, day, hour, minute }, timeZone) {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
  let date = new Date(utcGuess);
  let offset = getTimeZoneOffsetMinutes(date, timeZone);
  date = new Date(utcGuess - offset * 60000);
  const offset2 = getTimeZoneOffsetMinutes(date, timeZone);
  if (offset2 !== offset) {
    date = new Date(utcGuess - offset2 * 60000);
  }
  return date;
}

function parseDateOnly(value, field) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ApiError(400, `${field} must be a YYYY-MM-DD date.`, { [field]: `${field} must be a YYYY-MM-DD date.` });
  }
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new ApiError(400, `${field} must be a valid date.`, { [field]: `${field} must be a valid date.` });
  }
  return { year, month, day };
}

function addDays(dateParts, days) {
  const date = new Date(Date.UTC(dateParts.year, dateParts.month - 1, dateParts.day + days));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function compareDateParts(a, b) {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  return a.day - b.day;
}

export async function getBookableAvailability(userId, relationshipId, query = {}, { role = 'MENTEE' } = {}) {
  const relationship = await getAuthorizedRelationship(userId, relationshipId, { role });
  await assertBookableRelationship(relationship);

  const mentorAvailability = await getMentorAvailability(relationship.mentor);
  const timeZone = typeof mentorAvailability?.timeZone === 'string' && mentorAvailability.timeZone.trim()
    ? mentorAvailability.timeZone.trim()
    : null;
  const days = Array.isArray(mentorAvailability?.days) ? mentorAvailability.days : [];
  const timeSlots = Array.isArray(mentorAvailability?.timeSlots) ? mentorAvailability.timeSlots : [];
  if (!timeZone || days.length === 0 || timeSlots.length === 0) {
    return { availabilityConfigured: false, timeZone: timeZone || null, slots: [] };
  }

  const now = new Date();
  const nowParts = getZonedParts(now, timeZone);
  const today = {
    year: Number(nowParts.year),
    month: Number(nowParts.month),
    day: Number(nowParts.day),
  };
  const from = query.from ? parseDateOnly(query.from, 'from') : today;
  const to = query.to ? parseDateOnly(query.to, 'to') : addDays(from, 13);
  if (compareDateParts(to, from) < 0) {
    throw new ApiError(400, 'to must be on or after from.', { to: 'to must be on or after from.' });
  }
  const maxTo = addDays(from, 31);
  if (compareDateParts(to, maxTo) > 0) {
    throw new ApiError(400, 'Availability range cannot exceed 31 days.', { to: 'Availability range cannot exceed 31 days.' });
  }

  const rangeStartUtc = zonedTimeToUtc({ ...from, hour: 0, minute: 0 }, timeZone);
  const rangeEndUtc = zonedTimeToUtc({ ...addDays(to, 1), hour: 0, minute: 0 }, timeZone);

  const appointments = await Appointment.find({
    $or: [{ mentor: relationship.mentor }, { mentee: relationship.mentee }],
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
    scheduledStart: { $lt: rangeEndUtc },
    scheduledEnd: { $gt: rangeStartUtc },
  }).select('mentor mentee scheduledStart scheduledEnd status').lean();

  const slots = [];
  for (let cursor = { ...from }; compareDateParts(cursor, to) <= 0; cursor = addDays(cursor, 1)) {
    const weekdayProbe = zonedTimeToUtc({ ...cursor, hour: 12, minute: 0 }, timeZone);
    const weekday = getZonedParts(weekdayProbe, timeZone).weekday;
    if (!days.includes(weekday)) continue;

    for (const slot of timeSlots) {
      if (!slot?.start || !slot?.end || slot.end <= slot.start) continue;
      const [startHour, startMinute] = slot.start.split(':').map(Number);
      const [endHour, endMinute] = slot.end.split(':').map(Number);
      const scheduledStart = zonedTimeToUtc({ ...cursor, hour: startHour, minute: startMinute }, timeZone);
      const scheduledEnd = zonedTimeToUtc({ ...cursor, hour: endHour, minute: endMinute }, timeZone);
      if (scheduledEnd <= scheduledStart) continue;
      if (scheduledStart.getTime() <= Date.now()) continue;

      const conflict = appointments.some((appointment) => (
        scheduledStart < appointment.scheduledEnd && scheduledEnd > appointment.scheduledStart
      ));
      if (conflict) continue;

      slots.push({
        scheduledStart: scheduledStart.toISOString(),
        scheduledEnd: scheduledEnd.toISOString(),
        durationMinutes: Math.round((scheduledEnd.getTime() - scheduledStart.getTime()) / 60000),
        timezone: timeZone,
        localDate: `${String(cursor.year).padStart(4, '0')}-${String(cursor.month).padStart(2, '0')}-${String(cursor.day).padStart(2, '0')}`,
        localStart: slot.start,
        localEnd: slot.end,
      });
    }
  }

  return { availabilityConfigured: true, timeZone, from, to, slots };
}
