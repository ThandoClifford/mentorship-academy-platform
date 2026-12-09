import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { after, before, test } from 'node:test';
import '../config/env.js';
import Appointment from '../models/Appointment.js';
import MentorProfile from '../models/MentorProfile.js';
import MentorshipRelationship from '../models/MentorshipRelationship.js';
import Notification from '../models/Notification.js';
import User, { USER_ROLES } from '../models/User.js';
import { setMicrosoftGraphClientFactoryForTests } from '../services/microsoftGraphCalendarService.js';
import {
  cancelAppointment,
  completeAppointment,
  confirmAppointment,
  createAppointmentRequest,
  getBookableAvailability,
  rescheduleAppointment,
} from '../services/appointmentService.js';

let connected = false;
const originalMicrosoftEnvironment = {
  MICROSOFT_TENANT_ID: process.env.MICROSOFT_TENANT_ID,
  MICROSOFT_CLIENT_ID: process.env.MICROSOFT_CLIENT_ID,
  MICROSOFT_CLIENT_SECRET: process.env.MICROSOFT_CLIENT_SECRET,
  MICROSOFT_ORGANIZER_USER_ID: process.env.MICROSOFT_ORGANIZER_USER_ID,
};

function assertApiErrorStatus(statusCode) {
  return (error) => error?.statusCode === statusCode;
}

async function createUser(key, role) {
  return User.create({
    firstName: 'Appointment',
    lastName: `Test ${key}`,
    email: `${key}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}@example.test`,
    password: 'LocalTestPassword123!',
    role,
    isActive: true,
  });
}

function nextWeekdayAt(weekday, hour, minute, timeZone = 'UTC') {
  const weekdayIndex = {
    SUNDAY: 0, MONDAY: 1, TUESDAY: 2, WEDNESDAY: 3, THURSDAY: 4, FRIDAY: 5, SATURDAY: 6,
  }[weekday];
  const now = new Date();
  for (let i = 1; i < 30; i += 1) {
    const candidate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + i, 12, 0, 0));
    if (candidate.getUTCDay() !== weekdayIndex) continue;
    const year = candidate.getUTCFullYear();
    const month = candidate.getUTCMonth() + 1;
    const day = candidate.getUTCDate();
    // Interpret desired local wall-clock time in the target timezone by iterative offset resolution.
    const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
    let date = new Date(utcGuess);
    for (let pass = 0; pass < 3; pass += 1) {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
      }).formatToParts(date);
      const map = {};
      for (const part of parts) if (part.type !== 'literal') map[part.type] = part.value;
      const asUTC = Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day), Number(map.hour), Number(map.minute), Number(map.second));
      const offsetMinutes = (asUTC - date.getTime()) / 60000;
      date = new Date(utcGuess - offsetMinutes * 60000);
    }
    if (date.getTime() > Date.now() + 60 * 60 * 1000) return date;
  }
  throw new Error('Could not compute future weekday.');
}

async function createRelationship({ mentee, mentor, status = 'ACTIVE' }) {
  return MentorshipRelationship.create({
    mentee: mentee._id,
    mentor: mentor._id,
    requestedBy: mentee._id,
    status,
    adminApprovalStatus: 'NOT_REQUIRED',
    requestedAt: new Date(),
    respondedAt: status !== 'PENDING' ? new Date() : undefined,
    startedAt: ['ACTIVE', 'COMPLETED', 'ARCHIVED'].includes(status) ? new Date() : undefined,
  });
}

before(async () => {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI must be configured for appointment tests.');
  const uri = new URL(process.env.MONGO_URI);
  const host = uri.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error('Appointment tests are restricted to a loopback MongoDB host.');
  }
  const originalDatabase = decodeURIComponent(uri.pathname.split('/').filter(Boolean)[0] || '');
  if (uri.username && !uri.searchParams.has('authSource')) {
    uri.searchParams.set('authSource', originalDatabase || 'admin');
  }
  uri.pathname = `/tma_appointment_test_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  await mongoose.connect(uri.toString(), { serverSelectionTimeoutMS: 10000 });
  connected = true;
  await Promise.all([
    Appointment.init(),
    MentorProfile.init(),
    MentorshipRelationship.init(),
    Notification.init(),
    User.init(),
  ]);
});

after(async () => {
  setMicrosoftGraphClientFactoryForTests(null);
  for (const [key, value] of Object.entries(originalMicrosoftEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  if (!connected) return;
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

function configureMockGraph(onPost) {
  process.env.MICROSOFT_TENANT_ID = 'test-tenant';
  process.env.MICROSOFT_CLIENT_ID = 'test-client';
  process.env.MICROSOFT_CLIENT_SECRET = 'test-secret';
  process.env.MICROSOFT_ORGANIZER_USER_ID = 'organizer@example.test';
  const calls = [];
  setMicrosoftGraphClientFactoryForTests(() => ({
    api(path) {
      return {
        async post(body) {
          calls.push({ path, body });
          return onPost(path, body, calls.length);
        },
      };
    },
  }));
  return calls;
}

async function createTeamsAppointment(key, day = 'MONDAY') {
  const mentee = await createUser(`teams-mentee-${key}`, USER_ROLES.MENTEE);
  const mentor = await createUser(`teams-mentor-${key}`, USER_ROLES.MENTOR);
  await MentorProfile.create({
    user: mentor._id,
    status: 'APPROVED',
    availability: {
      days: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
      timeZone: 'Africa/Johannesburg',
      timeSlots: [{ start: '09:00', end: '17:00' }],
    },
  });
  const relationship = await createRelationship({ mentee, mentor, status: 'ACTIVE' });
  const start = nextWeekdayAt(day, 10, 0, 'Africa/Johannesburg');
  const appointment = await createAppointmentRequest(mentee._id, relationship._id, {
    title: 'Teams session',
    description: 'This profile data must not be sent to the calendar.',
    scheduledStart: start.toISOString(),
    scheduledEnd: new Date(start.getTime() + 60 * 60000).toISOString(),
    durationMinutes: 60,
    timezone: 'Africa/Johannesburg',
    meetingType: 'VIRTUAL',
    meetingProvider: 'TEAMS',
  });
  return { mentee, mentor, relationship, appointment, start };
}

function graphEvent(eventId) {
  return {
    id: eventId,
    onlineMeeting: {
      id: `teams-${eventId}`,
      joinUrl: `https://teams.microsoft.com/l/meetup-join/${eventId}`,
    },
  };
}

test('mentee can request appointment for ACTIVE assigned relationship and mentor is notified', async () => {
  const mentee = await createUser('mentee1', USER_ROLES.MENTEE);
  const mentor = await createUser('mentor1', USER_ROLES.MENTOR);
  await MentorProfile.create({
    user: mentor._id,
    status: 'APPROVED',
    availability: {
      days: ['MONDAY'],
      timeZone: 'Africa/Johannesburg',
      timeSlots: [{ start: '09:00', end: '12:00' }],
    },
  });
  const relationship = await createRelationship({ mentee, mentor, status: 'ACTIVE' });
  const start = nextWeekdayAt('MONDAY', 10, 0, 'Africa/Johannesburg');
  const end = new Date(start.getTime() + 60 * 60000);

  const appointment = await createAppointmentRequest(mentee._id, relationship._id, {
    title: 'Career planning',
    description: 'Discuss goals',
    scheduledStart: start.toISOString(),
    scheduledEnd: end.toISOString(),
    durationMinutes: 60,
    meetingType: 'VIRTUAL',
    meetingProvider: 'ZOOM',
    meetingLink: 'https://zoom.us/j/123456789',
  });

  assert.equal(appointment.status, 'REQUESTED');
  assert.equal(String(appointment.mentee.id || appointment.mentee), String(mentee._id));
  assert.equal(String(appointment.mentor.id || appointment.mentor), String(mentor._id));
  assert.equal(String(appointment.relationship), String(relationship._id));

  const notifications = await Notification.find({ recipient: mentor._id, type: 'APPOINTMENT_REQUESTED' }).lean();
  assert.equal(notifications.length, 1);
});

test('mentee cannot book for ACCEPTED relationship or another relationship', async () => {
  const mentee = await createUser('mentee2', USER_ROLES.MENTEE);
  const mentor = await createUser('mentor2', USER_ROLES.MENTOR);
  const otherMentee = await createUser('other2', USER_ROLES.MENTEE);
  await MentorProfile.create({
    user: mentor._id, status: 'APPROVED',
    availability: { days: ['TUESDAY'], timeZone: 'Africa/Johannesburg', timeSlots: [{ start: '09:00', end: '12:00' }] },
  });
  const accepted = await createRelationship({ mentee, mentor, status: 'ACCEPTED' });
  const active = await createRelationship({ mentee, mentor: await createUser('mentor2b', USER_ROLES.MENTOR), status: 'ACTIVE' });
  const start = nextWeekdayAt('TUESDAY', 10, 0, 'Africa/Johannesburg');
  const end = new Date(start.getTime() + 30 * 60000);
  const payload = {
    title: 'Check-in', scheduledStart: start.toISOString(), scheduledEnd: end.toISOString(),
    durationMinutes: 30, meetingType: 'PHONE',
  };

  await assert.rejects(createAppointmentRequest(mentee._id, accepted._id, payload), assertApiErrorStatus(409));
  await assert.rejects(createAppointmentRequest(otherMentee._id, active._id, payload), assertApiErrorStatus(403));
});

test('booking validates availability, past time, duration, and meeting details', async () => {
  const mentee = await createUser('mentee3', USER_ROLES.MENTEE);
  const mentor = await createUser('mentor3', USER_ROLES.MENTOR);
  await MentorProfile.create({
    user: mentor._id, status: 'APPROVED',
    availability: { days: ['WEDNESDAY'], timeZone: 'Africa/Johannesburg', timeSlots: [{ start: '09:00', end: '11:00' }] },
  });
  const relationship = await createRelationship({ mentee, mentor, status: 'ACTIVE' });
  const start = nextWeekdayAt('WEDNESDAY', 10, 0, 'Africa/Johannesburg');

  await assert.rejects(createAppointmentRequest(mentee._id, relationship._id, {
    title: 'Outside slot', scheduledStart: nextWeekdayAt('WEDNESDAY', 11, 30, 'Africa/Johannesburg').toISOString(),
    scheduledEnd: nextWeekdayAt('WEDNESDAY', 12, 0, 'Africa/Johannesburg').toISOString(),
    durationMinutes: 30, meetingType: 'PHONE',
  }), assertApiErrorStatus(400));

  await assert.rejects(createAppointmentRequest(mentee._id, relationship._id, {
    title: 'Past', scheduledStart: new Date(Date.now() - 60 * 60000).toISOString(),
    scheduledEnd: new Date(Date.now() - 30 * 60000).toISOString(),
    durationMinutes: 30, meetingType: 'PHONE',
  }), assertApiErrorStatus(400));

  await assert.rejects(createAppointmentRequest(mentee._id, relationship._id, {
    title: 'Too short', scheduledStart: start.toISOString(),
    scheduledEnd: new Date(start.getTime() + 10 * 60000).toISOString(),
    durationMinutes: 10, meetingType: 'PHONE',
  }), assertApiErrorStatus(400));

  await assert.rejects(createAppointmentRequest(mentee._id, relationship._id, {
    title: 'Missing link', scheduledStart: start.toISOString(),
    scheduledEnd: new Date(start.getTime() + 30 * 60000).toISOString(),
    durationMinutes: 30, meetingType: 'VIRTUAL', meetingProvider: 'ZOOM',
  }), assertApiErrorStatus(400));
});

test('prevents overlapping active appointments for mentor and mentee', async () => {
  const mentee = await createUser('mentee4', USER_ROLES.MENTEE);
  const mentee2 = await createUser('mentee4b', USER_ROLES.MENTEE);
  const mentor = await createUser('mentor4', USER_ROLES.MENTOR);
  await MentorProfile.create({
    user: mentor._id, status: 'APPROVED',
    availability: { days: ['THURSDAY'], timeZone: 'Africa/Johannesburg', timeSlots: [{ start: '09:00', end: '12:00' }] },
  });
  const rel1 = await createRelationship({ mentee, mentor, status: 'ACTIVE' });
  const rel2 = await createRelationship({ mentee: mentee2, mentor, status: 'ACTIVE' });
  const start = nextWeekdayAt('THURSDAY', 10, 0, 'Africa/Johannesburg');
  const payload = {
    title: 'Overlap', scheduledStart: start.toISOString(),
    scheduledEnd: new Date(start.getTime() + 60 * 60000).toISOString(),
    durationMinutes: 60, meetingType: 'PHONE',
  };

  await createAppointmentRequest(mentee._id, rel1._id, payload);
  await assert.rejects(createAppointmentRequest(mentee2._id, rel2._id, payload), assertApiErrorStatus(409));
});

test('mentor confirms, participant cancels/completes, and reschedule links replacement', async () => {
  const mentee = await createUser('mentee5', USER_ROLES.MENTEE);
  const mentor = await createUser('mentor5', USER_ROLES.MENTOR);
  await MentorProfile.create({
    user: mentor._id, status: 'APPROVED',
    availability: { days: ['FRIDAY'], timeZone: 'Africa/Johannesburg', timeSlots: [{ start: '09:00', end: '15:00' }] },
  });
  const relationship = await createRelationship({ mentee, mentor, status: 'ACTIVE' });
  const start = nextWeekdayAt('FRIDAY', 10, 0, 'Africa/Johannesburg');
  const end = new Date(start.getTime() + 60 * 60000);
  const appointment = await createAppointmentRequest(mentee._id, relationship._id, {
    title: 'Session', scheduledStart: start.toISOString(), scheduledEnd: end.toISOString(),
    durationMinutes: 60, meetingType: 'IN_PERSON', location: 'Office A',
  });

  const confirmed = await confirmAppointment(mentor._id, relationship._id, appointment.id);
  assert.equal(confirmed.status, 'CONFIRMED');

  const replacementStart = nextWeekdayAt('FRIDAY', 13, 0, 'Africa/Johannesburg');
  const replacement = await rescheduleAppointment(mentee._id, relationship._id, appointment.id, {
    scheduledStart: replacementStart.toISOString(),
    scheduledEnd: new Date(replacementStart.getTime() + 60 * 60000).toISOString(),
    durationMinutes: 60,
    meetingType: 'IN_PERSON',
    location: 'Office B',
  });
  assert.equal(replacement.status, 'REQUESTED');
  assert.equal(String(replacement.rescheduledFrom), String(appointment.id));

  const old = await Appointment.findById(appointment.id).lean();
  assert.equal(old.status, 'RESCHEDULED');
  assert.equal(String(old.rescheduledTo), String(replacement.id));

  const confirmedReplacement = await confirmAppointment(mentor._id, relationship._id, replacement.id);
  assert.equal(confirmedReplacement.status, 'CONFIRMED');

  const completed = await completeAppointment(mentor._id, relationship._id, replacement.id);
  assert.equal(completed.status, 'COMPLETED');

  const start2 = nextWeekdayAt('FRIDAY', 14, 30, 'Africa/Johannesburg');
  const cancelAppt = await createAppointmentRequest(mentee._id, relationship._id, {
    title: 'Cancel me', scheduledStart: start2.toISOString(), scheduledEnd: new Date(start2.getTime() + 30 * 60000).toISOString(),
    durationMinutes: 30, meetingType: 'PHONE',
  });
  const cancelled = await cancelAppointment(mentee._id, relationship._id, cancelAppt.id, { cancellationReason: 'Conflict' });
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(cancelled.cancellationReason, 'Conflict');
});

test('mentee cannot complete a confirmed appointment', async () => {
  const mentee = await createUser('mentee-complete', USER_ROLES.MENTEE);
  const mentor = await createUser('mentor-complete', USER_ROLES.MENTOR);
  await MentorProfile.create({
    user: mentor._id,
    status: 'APPROVED',
    availability: {
      days: ['THURSDAY'],
      timeZone: 'Africa/Johannesburg',
      timeSlots: [{ start: '09:00', end: '12:00' }],
    },
  });
  const relationship = await createRelationship({ mentee, mentor, status: 'ACTIVE' });
  const start = nextWeekdayAt('THURSDAY', 10, 0, 'Africa/Johannesburg');
  const end = new Date(start.getTime() + 60 * 60000);

  const appointment = await createAppointmentRequest(mentee._id, relationship._id, {
    title: 'Mentor-only completion',
    scheduledStart: start.toISOString(),
    scheduledEnd: end.toISOString(),
    durationMinutes: 60,
    meetingType: 'PHONE',
  });

  const confirmed = await confirmAppointment(mentor._id, relationship._id, appointment.id);
  assert.equal(confirmed.status, 'CONFIRMED');

  await assert.rejects(
    completeAppointment(mentee._id, relationship._id, appointment.id),
    assertApiErrorStatus(403),
  );

  const persisted = await Appointment.findById(appointment.id).lean();
  assert.equal(persisted.status, 'CONFIRMED');
});

  test('Teams confirmation persists event details, keeps secrets private, and is idempotent', async () => {
    const calls = configureMockGraph(async (path) => {
      assert.match(path, /\/calendar\/events$/);
      return graphEvent('teams-event-success');
    });
    const { mentee, mentor, relationship, appointment } = await createTeamsAppointment('success');
    assert.equal(appointment.meetingLink, '');

    const confirmed = await confirmAppointment(mentor._id, relationship._id, appointment.id);
    assert.equal(confirmed.status, 'CONFIRMED');
    assert.equal(confirmed.meetingLink, 'https://teams.microsoft.com/l/meetup-join/teams-event-success');
    assert.equal(Object.hasOwn(confirmed, 'calendarIntegration'), false);
    assert.equal(JSON.stringify(confirmed).includes('test-secret'), false);

    const persisted = await Appointment.findById(appointment.id).lean();
    assert.equal(persisted.calendarIntegration.graphEventId, 'teams-event-success');
    assert.equal(persisted.calendarIntegration.teamsMeetingId, 'teams-teams-event-success');
    assert.equal(persisted.calendarIntegration.organizerUserId, 'organizer@example.test');
    assert.equal(persisted.calendarIntegration.syncStatus, 'SYNCED');
    assert.equal(persisted.meetingLink, confirmed.meetingLink);

    const repeated = await confirmAppointment(mentor._id, relationship._id, appointment.id);
    assert.equal(repeated.meetingLink, confirmed.meetingLink);
    assert.equal(calls.length, 1);
    assert.equal(await Notification.countDocuments({ recipient: mentee._id, type: 'APPOINTMENT_CONFIRMED' }), 1);
  });

  test('concurrent Teams confirmations create one calendar event', async () => {
    const calls = configureMockGraph(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return graphEvent('teams-event-concurrent');
    });
    const { mentee, mentor, relationship, appointment } = await createTeamsAppointment('concurrent');

    const results = await Promise.all([
      confirmAppointment(mentor._id, relationship._id, appointment.id),
      confirmAppointment(mentor._id, relationship._id, appointment.id),
    ]);

    assert.deepEqual(results.map((result) => result.status), ['CONFIRMED', 'CONFIRMED']);
    assert.equal(calls.filter((call) => call.path.endsWith('/calendar/events')).length, 1);
    assert.equal(await Notification.countDocuments({ recipient: mentee._id, type: 'APPOINTMENT_CONFIRMED' }), 1);
  });

  test('a failed Teams event creation falls back to confirmed appointment and retries safely', async () => {
    let createAttempts = 0;
    const calls = configureMockGraph(async () => {
      createAttempts += 1;
      if (createAttempts === 1) {
        throw Object.assign(new Error('private Graph error body'), { statusCode: 503 });
      }
      return graphEvent('teams-event-retried');
    });
    const { mentor, relationship, appointment } = await createTeamsAppointment('retry');

    const firstResult = await confirmAppointment(mentor._id, relationship._id, appointment.id);
    assert.equal(firstResult.status, 'CONFIRMED');
    assert.equal(firstResult.meetingLink, '');
    let persisted = await Appointment.findById(appointment.id).lean();
    assert.equal(persisted.calendarIntegration.syncStatus, 'FAILED');
    assert.equal(persisted.calendarIntegration.lastErrorCode, 'MICROSOFT_GRAPH_UNAVAILABLE');
    assert.equal(JSON.stringify(persisted).includes('private Graph error body'), false);

    const retriedResult = await confirmAppointment(mentor._id, relationship._id, appointment.id);
    assert.equal(retriedResult.meetingLink, 'https://teams.microsoft.com/l/meetup-join/teams-event-retried');
    persisted = await Appointment.findById(appointment.id).lean();
    assert.equal(persisted.calendarIntegration.syncStatus, 'SYNCED');
    assert.equal(calls.filter((call) => call.path.endsWith('/calendar/events')).length, 2);
  });

  test('missing Microsoft configuration leaves appointment confirmed and records safe failure', async () => {
    const original = Object.fromEntries(
      ['MICROSOFT_TENANT_ID', 'MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET', 'MICROSOFT_ORGANIZER_USER_ID']
        .map((key) => [key, process.env[key]]),
    );
    const { mentor, relationship, appointment } = await createTeamsAppointment('unconfigured');
    for (const key of Object.keys(original)) delete process.env[key];

    try {
      const result = await confirmAppointment(mentor._id, relationship._id, appointment.id);
      assert.equal(result.status, 'CONFIRMED');
      assert.equal(result.meetingLink, '');
      const persisted = await Appointment.findById(appointment.id).lean();
      assert.equal(persisted.calendarIntegration.syncStatus, 'FAILED');
      assert.equal(persisted.calendarIntegration.lastErrorCode, 'MICROSOFT_GRAPH_NOT_CONFIGURED');
      assert.equal(JSON.stringify(result).includes('MICROSOFT_GRAPH_NOT_CONFIGURED'), false);
    } finally {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  test('non-Teams confirmation does not call Microsoft Graph', async () => {
    let graphCalls = 0;
    configureMockGraph(async () => {
      graphCalls += 1;
      return graphEvent('unexpected');
    });
    const mentee = await createUser('non-teams-mentee', USER_ROLES.MENTEE);
    const mentor = await createUser('non-teams-mentor', USER_ROLES.MENTOR);
    await MentorProfile.create({
      user: mentor._id,
      status: 'APPROVED',
      availability: {
        days: ['MONDAY'],
        timeZone: 'Africa/Johannesburg',
        timeSlots: [{ start: '09:00', end: '12:00' }],
      },
    });
    const relationship = await createRelationship({ mentee, mentor, status: 'ACTIVE' });
    const start = nextWeekdayAt('MONDAY', 10, 0, 'Africa/Johannesburg');
    const appointment = await createAppointmentRequest(mentee._id, relationship._id, {
      title: 'Non-Teams session',
      scheduledStart: start.toISOString(),
      scheduledEnd: new Date(start.getTime() + 30 * 60000).toISOString(),
      durationMinutes: 30,
      meetingType: 'VIRTUAL',
      meetingProvider: 'ZOOM',
      meetingLink: 'https://zoom.us/j/123456789',
    });

    await confirmAppointment(mentor._id, relationship._id, appointment.id);
    assert.equal(graphCalls, 0);
  });

  test('cancellation is retryable and cancellation without a synced event skips Graph', async () => {
    let cancellationAttempts = 0;
    const calls = configureMockGraph(async (path) => {
      if (path.endsWith('/calendar/events')) return graphEvent('teams-event-cancel');
      cancellationAttempts += 1;
      if (cancellationAttempts === 1) {
        throw Object.assign(new Error('private cancellation error'), { statusCode: 503 });
      }
      return undefined;
    });
    const { mentee, mentor, relationship, appointment } = await createTeamsAppointment('cancel');
    await confirmAppointment(mentor._id, relationship._id, appointment.id);

    const cancelled = await cancelAppointment(mentee._id, relationship._id, appointment.id, {
      cancellationReason: 'Schedule conflict',
    });
    assert.equal(cancelled.status, 'CANCELLED');
    let persisted = await Appointment.findById(appointment.id).lean();
    assert.equal(persisted.calendarIntegration.syncStatus, 'CANCEL_FAILED');

    const retried = await cancelAppointment(mentee._id, relationship._id, appointment.id, {});
    assert.equal(retried.status, 'CANCELLED');
    persisted = await Appointment.findById(appointment.id).lean();
    assert.equal(persisted.calendarIntegration.syncStatus, 'CANCELLED');
    assert.equal(calls.filter((call) => call.path.endsWith('/cancel')).length, 2);

    const noEvent = await createTeamsAppointment('cancel-no-event', 'TUESDAY');
    await cancelAppointment(noEvent.mentee._id, noEvent.relationship._id, noEvent.appointment.id, {
      cancellationReason: 'No longer needed',
    });
    assert.equal(calls.length, 3);
  });

  test('rescheduling cancels the old Teams event and creates a new event only on replacement confirmation', async () => {
    let eventNumber = 0;
    const calls = configureMockGraph(async (path) => {
      if (path.endsWith('/calendar/events')) {
        eventNumber += 1;
        return graphEvent(`teams-event-reschedule-${eventNumber}`);
      }
      return undefined;
    });
    const { mentee, mentor, relationship, appointment } = await createTeamsAppointment('reschedule');
    await confirmAppointment(mentor._id, relationship._id, appointment.id);

    const replacement = await rescheduleAppointment(mentee._id, relationship._id, appointment.id, {
      scheduledStart: nextWeekdayAt('TUESDAY', 11, 0, 'Africa/Johannesburg').toISOString(),
      durationMinutes: 60,
    });
    assert.equal(replacement.status, 'REQUESTED');
    assert.equal(replacement.meetingLink, '');
    const old = await Appointment.findById(appointment.id).lean();
    assert.equal(old.status, 'RESCHEDULED');
    assert.equal(old.calendarIntegration.syncStatus, 'CANCELLED');
    assert.equal(String(old.calendarIntegration.graphEventId), 'teams-event-reschedule-1');
    const replacementRecord = await Appointment.findById(replacement.id).lean();
    assert.equal(replacementRecord.meetingLink, '');
    assert.equal(replacementRecord.calendarIntegration.graphEventId, '');
    assert.equal(replacementRecord.calendarIntegration.syncStatus, 'NOT_REQUIRED');
    assert.equal(calls.filter((call) => call.path.endsWith('/calendar/events')).length, 1);
    assert.equal(calls.filter((call) => call.path.endsWith('/cancel')).length, 1);

    const confirmedReplacement = await confirmAppointment(mentor._id, relationship._id, replacement.id);
    assert.equal(confirmedReplacement.meetingLink, 'https://teams.microsoft.com/l/meetup-join/teams-event-reschedule-2');
    const finalReplacement = await Appointment.findById(replacement.id).lean();
    assert.equal(finalReplacement.calendarIntegration.graphEventId, 'teams-event-reschedule-2');
    assert.equal(calls.filter((call) => call.path.endsWith('/calendar/events')).length, 2);
  });

test('bookable availability excludes conflicts and past slots', async () => {
  const mentee = await createUser('mentee6', USER_ROLES.MENTEE);
  const mentor = await createUser('mentor6', USER_ROLES.MENTOR);
  await MentorProfile.create({
    user: mentor._id, status: 'APPROVED',
    availability: { days: ['MONDAY'], timeZone: 'Africa/Johannesburg', timeSlots: [{ start: '09:00', end: '10:00' }, { start: '10:00', end: '11:00' }] },
  });
  const relationship = await createRelationship({ mentee, mentor, status: 'ACTIVE' });
  const start = nextWeekdayAt('MONDAY', 9, 0, 'Africa/Johannesburg');
  await createAppointmentRequest(mentee._id, relationship._id, {
    title: 'Busy', scheduledStart: start.toISOString(), scheduledEnd: new Date(start.getTime() + 60 * 60000).toISOString(),
    durationMinutes: 60, meetingType: 'PHONE',
  });

  const from = start.toISOString().slice(0, 10);
  const availability = await getBookableAvailability(mentee._id, relationship._id, { from, to: from });
  assert.equal(availability.availabilityConfigured, true);
  const hasNineOClock = availability.slots.some((slot) => slot.localStart === '09:00');
  assert.equal(hasNineOClock, false);
});
