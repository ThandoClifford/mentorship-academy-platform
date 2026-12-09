import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  cancelTeamsCalendarEvent,
  createGraphTransactionId,
  createTeamsCalendarEvent,
  MicrosoftGraphCalendarError,
  setMicrosoftGraphClientFactoryForTests,
  toGraphDateTimeTimeZone,
} from '../services/microsoftGraphCalendarService.js';

const originalEnvironment = {
  MICROSOFT_TENANT_ID: process.env.MICROSOFT_TENANT_ID,
  MICROSOFT_CLIENT_ID: process.env.MICROSOFT_CLIENT_ID,
  MICROSOFT_CLIENT_SECRET: process.env.MICROSOFT_CLIENT_SECRET,
  MICROSOFT_ORGANIZER_USER_ID: process.env.MICROSOFT_ORGANIZER_USER_ID,
};

function configureGraphEnvironment() {
  process.env.MICROSOFT_TENANT_ID = 'test-tenant';
  process.env.MICROSOFT_CLIENT_ID = 'test-client';
  process.env.MICROSOFT_CLIENT_SECRET = 'test-secret';
  process.env.MICROSOFT_ORGANIZER_USER_ID = 'organizer@example.test';
}

afterEach(() => {
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  setMicrosoftGraphClientFactoryForTests(null);
});

test('creates a minimal Teams calendar event with UTC instants and stable transaction ID', async () => {
  configureGraphEnvironment();
  let requestPath;
  let requestBody;
  const graphClient = {
    api(path) {
      requestPath = path;
      return {
        async post(body) {
          requestBody = body;
          return {
            id: 'graph-event-1',
            onlineMeeting: {
              id: 'teams-meeting-1',
              joinUrl: 'https://teams.microsoft.com/l/meetup-join/test',
            },
          };
        },
      };
    },
  };
  setMicrosoftGraphClientFactoryForTests(() => graphClient);

  const appointment = {
    _id: '0123456789abcdef01234567',
    scheduledStart: new Date('2027-06-01T08:30:00.000Z'),
    scheduledEnd: new Date('2027-06-01T09:30:00.000Z'),
    timezone: 'Africa/Johannesburg',
    title: 'Private appointment title',
    description: 'Private appointment details',
  };
  const result = await createTeamsCalendarEvent({
    appointment,
    mentor: { email: 'mentor@example.test' },
    mentee: { email: 'mentee@example.test' },
  });

  assert.equal(requestPath, '/users/organizer%40example.test/calendar/events');
  assert.equal(requestBody.subject, 'TMA Mentorship Session');
  assert.equal(requestBody.isOnlineMeeting, true);
  assert.equal(requestBody.onlineMeetingProvider, 'teamsForBusiness');
  assert.deepEqual(requestBody.start, { dateTime: '2027-06-01T08:30:00', timeZone: 'UTC' });
  assert.deepEqual(requestBody.end, { dateTime: '2027-06-01T09:30:00', timeZone: 'UTC' });
  assert.deepEqual(requestBody.attendees.map((attendee) => attendee.emailAddress.address), [
    'mentor@example.test',
    'mentee@example.test',
  ]);
  assert.equal(requestBody.transactionId, createGraphTransactionId(appointment._id));
  assert.doesNotMatch(JSON.stringify(requestBody), /Private appointment/);
  assert.deepEqual(result, {
    eventId: 'graph-event-1',
    meetingId: 'teams-meeting-1',
    joinUrl: 'https://teams.microsoft.com/l/meetup-join/test',
    organizerUserId: 'organizer@example.test',
  });
  assert.equal(JSON.stringify(result).includes('test-secret'), false);
});

test('normalizes Graph failures without retaining provider details', async () => {
  configureGraphEnvironment();
  setMicrosoftGraphClientFactoryForTests(() => ({
    api() {
      return { post: async () => { throw Object.assign(new Error('secret provider response'), { statusCode: 403 }); } };
    },
  }));

  await assert.rejects(
    createTeamsCalendarEvent({
      appointment: {
        _id: '0123456789abcdef01234567',
        scheduledStart: new Date('2027-06-01T08:30:00.000Z'),
        scheduledEnd: new Date('2027-06-01T09:30:00.000Z'),
      },
      mentor: { email: 'mentor@example.test' },
      mentee: { email: 'mentee@example.test' },
    }),
    (error) => {
      assert.ok(error instanceof MicrosoftGraphCalendarError);
      assert.equal(error.code, 'MICROSOFT_GRAPH_AUTHORIZATION_FAILED');
      assert.equal(error.message, 'MICROSOFT_GRAPH_AUTHORIZATION_FAILED');
      assert.equal(JSON.stringify(error).includes('secret provider response'), false);
      return true;
    },
  );
});

test('cancels the organizer calendar event through the event cancel action', async () => {
  configureGraphEnvironment();
  let requestPath;
  let requestBody;
  setMicrosoftGraphClientFactoryForTests(() => ({
    api(path) {
      requestPath = path;
      return {
        async post(body) {
          requestBody = body;
        },
      };
    },
  }));

  await cancelTeamsCalendarEvent({ eventId: 'event-2', organizerUserId: 'organizer@example.test' });
  assert.equal(requestPath, '/users/organizer%40example.test/events/event-2/cancel');
  assert.deepEqual(requestBody, { comment: 'The TMA appointment has been cancelled.' });
});

test('converts an appointment instant to the Graph-supported UTC timezone', () => {
  assert.deepEqual(
    toGraphDateTimeTimeZone(new Date('2027-01-15T12:45:00.000Z')),
    { dateTime: '2027-01-15T12:45:00', timeZone: 'UTC' },
  );
  assert.equal(createGraphTransactionId('appointment-a'), createGraphTransactionId('appointment-a'));
  assert.notEqual(createGraphTransactionId('appointment-a'), createGraphTransactionId('appointment-b'));
});
