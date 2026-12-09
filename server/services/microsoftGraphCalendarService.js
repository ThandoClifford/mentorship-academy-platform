import { createHash } from 'node:crypto';
import { Client, MiddlewareFactory } from '@microsoft/microsoft-graph-client';
import { ClientSecretCredential } from '@azure/identity';
import { TokenCredentialAuthenticationProvider } from '@microsoft/microsoft-graph-client/authProviders/azureTokenCredentials/index.js';

const GRAPH_SCOPE = 'https://graph.microsoft.com/.default';
const GRAPH_TIMEZONE = 'UTC';
const GRAPH_TIMEOUT_MS = 15000;

export class MicrosoftGraphCalendarError extends Error {
  constructor(code) {
    super(code);
    this.name = 'MicrosoftGraphCalendarError';
    this.code = code;
  }
}

let graphClientFactory = createConfiguredGraphClient;
let cachedGraphClient = null;

function getGraphConfiguration() {
  const { MICROSOFT_TENANT_ID, MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET, MICROSOFT_ORGANIZER_USER_ID } = process.env;
  if (![MICROSOFT_TENANT_ID, MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET, MICROSOFT_ORGANIZER_USER_ID]
    .every((value) => typeof value === 'string' && value.trim())) {
    throw new MicrosoftGraphCalendarError('MICROSOFT_GRAPH_NOT_CONFIGURED');
  }
  return {
    tenantId: MICROSOFT_TENANT_ID.trim(),
    clientId: MICROSOFT_CLIENT_ID.trim(),
    clientSecret: MICROSOFT_CLIENT_SECRET,
    organizerUserId: MICROSOFT_ORGANIZER_USER_ID.trim(),
  };
}

function createConfiguredGraphClient() {
  const configuration = getGraphConfiguration();
  const credential = new ClientSecretCredential(
    configuration.tenantId,
    configuration.clientId,
    configuration.clientSecret,
  );
  const authProvider = new TokenCredentialAuthenticationProvider(credential, { scopes: [GRAPH_SCOPE] });
  const timeoutMiddleware = {
    nextMiddleware: null,
    async execute(context) {
      context.options = {
        ...context.options,
        signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
      };
      await this.nextMiddleware.execute(context);
    },
    setNext(nextMiddleware) {
      this.nextMiddleware = nextMiddleware;
    },
  };
  const middleware = MiddlewareFactory.getDefaultMiddlewareChain(authProvider);
  middleware.splice(-1, 0, timeoutMiddleware);
  return Client.initWithMiddleware({ middleware });
}

async function getGraphClient() {
  if (!cachedGraphClient) {
    try {
      cachedGraphClient = await graphClientFactory();
    } catch (error) {
      if (error instanceof MicrosoftGraphCalendarError) throw error;
      throw new MicrosoftGraphCalendarError('MICROSOFT_GRAPH_AUTHENTICATION_FAILED');
    }
  }
  return cachedGraphClient;
}

function normalizeGraphError(error) {
  const status = Number(error?.statusCode || error?.status);
  if (status === 404) return 'MICROSOFT_GRAPH_EVENT_NOT_FOUND';
  if (status === 401 || status === 403) return 'MICROSOFT_GRAPH_AUTHORIZATION_FAILED';
  if (status === 429) return 'MICROSOFT_GRAPH_RATE_LIMITED';
  if (status >= 500) return 'MICROSOFT_GRAPH_UNAVAILABLE';
  if (['AbortError', 'TimeoutError'].includes(error?.name) || error?.code === 'ETIMEDOUT') {
    return 'MICROSOFT_GRAPH_TIMEOUT';
  }
  return 'MICROSOFT_GRAPH_REQUEST_FAILED';
}

function requireParticipantEmail(participant) {
  const email = typeof participant?.email === 'string' ? participant.email.trim() : '';
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new MicrosoftGraphCalendarError('APPOINTMENT_ATTENDEE_UNAVAILABLE');
  }
  return email;
}

export function toGraphDateTimeTimeZone(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new MicrosoftGraphCalendarError('APPOINTMENT_TIME_INVALID');
  }
  return {
    dateTime: date.toISOString().replace(/\.\d{3}Z$/, ''),
    timeZone: GRAPH_TIMEZONE,
  };
}

export function createGraphTransactionId(appointmentId) {
  const hash = createHash('sha256').update(`tma-appointment-${String(appointmentId)}`).digest('hex').slice(0, 32).split('');
  hash[12] = '5';
  hash[16] = ((Number.parseInt(hash[16], 16) & 0x3) | 0x8).toString(16);
  const value = hash.join('');
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

export function getMicrosoftOrganizerUserId() {
  return getGraphConfiguration().organizerUserId;
}

export async function createTeamsCalendarEvent({ appointment, mentor, mentee }) {
  const { organizerUserId } = getGraphConfiguration();
  const event = {
    subject: 'TMA Mentorship Session',
    body: {
      contentType: 'text',
      content: 'Scheduled mentorship session.',
    },
    start: toGraphDateTimeTimeZone(appointment.scheduledStart),
    end: toGraphDateTimeTimeZone(appointment.scheduledEnd),
    attendees: [mentor, mentee].map((participant) => ({
      emailAddress: { address: requireParticipantEmail(participant) },
      type: 'required',
    })),
    isOnlineMeeting: true,
    onlineMeetingProvider: 'teamsForBusiness',
    transactionId: createGraphTransactionId(appointment._id),
    allowNewTimeProposals: false,
  };

  let response;
  try {
    const graphClient = await getGraphClient();
    response = await graphClient
      .api(`/users/${encodeURIComponent(organizerUserId)}/calendar/events`)
      .post(event);
  } catch (error) {
    if (error instanceof MicrosoftGraphCalendarError) throw error;
    throw new MicrosoftGraphCalendarError(normalizeGraphError(error));
  }

  const eventId = typeof response?.id === 'string' ? response.id : '';
  const joinUrl = typeof response?.onlineMeeting?.joinUrl === 'string'
    ? response.onlineMeeting.joinUrl
    : '';
  if (!eventId || !joinUrl) {
    throw new MicrosoftGraphCalendarError('MICROSOFT_GRAPH_INVALID_RESPONSE');
  }

  return {
    eventId,
    meetingId: typeof response.onlineMeeting.id === 'string' ? response.onlineMeeting.id : '',
    joinUrl,
    organizerUserId,
  };
}

export async function cancelTeamsCalendarEvent({ eventId, organizerUserId }) {
  if (!eventId || !organizerUserId) {
    throw new MicrosoftGraphCalendarError('MICROSOFT_GRAPH_EVENT_REFERENCE_MISSING');
  }

  try {
    const graphClient = await getGraphClient();
    await graphClient
      .api(`/users/${encodeURIComponent(organizerUserId)}/events/${encodeURIComponent(eventId)}/cancel`)
      .post({ comment: 'The TMA appointment has been cancelled.' });
  } catch (error) {
    if (Number(error?.statusCode || error?.status) === 404) return;
    if (error instanceof MicrosoftGraphCalendarError) throw error;
    throw new MicrosoftGraphCalendarError(normalizeGraphError(error));
  }
}

export function setMicrosoftGraphClientFactoryForTests(factory) {
  graphClientFactory = factory || createConfiguredGraphClient;
  cachedGraphClient = null;
}
