import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import * as appointmentService from '../../services/appointmentService.js';
import * as mentorshipService from '../../services/mentorshipService.js';
import '../../styles/appointments.css';

const MEETING_TYPES = ['VIRTUAL', 'IN_PERSON', 'PHONE', 'OTHER'];
const MEETING_PROVIDERS = ['NONE', 'TEAMS', 'ZOOM', 'GOOGLE_MEET', 'WHATSAPP', 'OTHER'];
const DURATION_OPTIONS = [30, 45, 60, 90];
const UPCOMING_STATUSES = new Set(['REQUESTED', 'CONFIRMED']);
const HISTORY_STATUSES = new Set(['COMPLETED', 'CANCELLED', 'RESCHEDULED', 'NO_SHOW']);

function formatStatus(status) {
  return String(status || '').replace(/_/g, ' ');
}

function statusMessage(status) {
  switch (status) {
    case 'REQUESTED':
      return 'Waiting for your mentor to confirm this appointment.';
    case 'CONFIRMED':
      return 'Your appointment is confirmed.';
    case 'CANCELLED':
      return 'This appointment was cancelled.';
    case 'RESCHEDULED':
      return 'This appointment was rescheduled.';
    case 'COMPLETED':
      return 'This appointment has been completed.';
    case 'NO_SHOW':
      return 'This appointment was marked as no-show.';
    default:
      return '';
  }
}

function formatDateTime(value, timeZone) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: timeZone || undefined,
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

function formatSlot(slot) {
  if (slot.localStart && slot.localEnd) return `${slot.localStart} - ${slot.localEnd}`;
  return `${formatDateTime(slot.scheduledStart, slot.timezone)} - ${formatDateTime(slot.scheduledEnd, slot.timezone)}`;
}

function tomorrowDateValue() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function emptyForm() {
  return {
    title: '',
    description: '',
    durationMinutes: 60,
    meetingType: 'VIRTUAL',
    meetingProvider: 'TEAMS',
    meetingLink: '',
    location: '',
  };
}

function appointmentError(err, fallback) {
  return err?.response?.data?.message || err?.message || fallback;
}

function meetingDetails(appointment) {
  if (appointment.meetingType === 'VIRTUAL') {
    return appointment.meetingLink ? `${appointment.meetingProvider || 'VIRTUAL'} · ${appointment.meetingLink}` : (appointment.meetingProvider || '—');
  }
  if (appointment.meetingType === 'IN_PERSON') return appointment.location || '—';
  if (appointment.meetingType === 'PHONE') return 'Phone call';
  return appointment.location || appointment.meetingLink || '—';
}

function AppointmentStatus({ status }) {
  return <span className={`appointment-status status-${String(status || '').toLowerCase()}`}>{formatStatus(status)}</span>;
}

function AppointmentCard({ appointment, roleLabel, onView, actions }) {
  const counterpart = roleLabel === 'Mentor' ? appointment.mentor : appointment.mentee;
  const name = counterpart ? `${counterpart.firstName || ''} ${counterpart.lastName || ''}`.trim() : roleLabel;
  return (
    <article className="appointment-card">
      <div className="appointment-card-header">
        <div>
          <h3>{appointment.title}</h3>
          <div className="appointment-meta">
            <div><strong>{roleLabel}:</strong> {name || '—'}</div>
            <div><strong>When:</strong> {formatDateTime(appointment.scheduledStart, appointment.timezone)} ({appointment.timezone || '—'})</div>
            <div><strong>Duration:</strong> {appointment.durationMinutes} min</div>
            <div><strong>Meeting:</strong> {formatStatus(appointment.meetingType)}{appointment.meetingProvider && appointment.meetingProvider !== 'NONE' ? ` · ${formatStatus(appointment.meetingProvider)}` : ''}</div>
            <div><strong>Details:</strong> {meetingDetails(appointment)}</div>
          </div>
        </div>
        <AppointmentStatus status={appointment.status} />
      </div>
      <div className="appointment-actions">
        <button type="button" className="button-secondary" onClick={() => onView(appointment)}>View details</button>
        {actions}
      </div>
    </article>
  );
}

function DetailModal({ appointment, onClose }) {
  if (!appointment) return null;
  const mentorName = appointment.mentor ? `${appointment.mentor.firstName || ''} ${appointment.mentor.lastName || ''}`.trim() : '—';
  const menteeName = appointment.mentee ? `${appointment.mentee.firstName || ''} ${appointment.mentee.lastName || ''}`.trim() : '—';
  return (
    <div className="appointment-modal-backdrop" role="dialog" aria-modal="true">
      <div className="appointment-modal">
        <div className="appointment-modal-header">
          <div>
            <h2>{appointment.title}</h2>
            <p className="appointment-notice info" style={{ marginTop: '0.75rem' }}>{statusMessage(appointment.status)}</p>
          </div>
          <button type="button" className="button-secondary" onClick={onClose}>Close</button>
        </div>
        <div className="appointment-detail-grid">
          <div><strong>Status:</strong> <AppointmentStatus status={appointment.status} /></div>
          <div><strong>Mentor:</strong> {mentorName}</div>
          <div><strong>Mentee:</strong> {menteeName}</div>
          <div><strong>Date/time:</strong> {formatDateTime(appointment.scheduledStart, appointment.timezone)} - {formatDateTime(appointment.scheduledEnd, appointment.timezone)}</div>
          <div><strong>Timezone:</strong> {appointment.timezone || '—'}</div>
          <div><strong>Duration:</strong> {appointment.durationMinutes} minutes</div>
          <div><strong>Meeting type:</strong> {formatStatus(appointment.meetingType)}</div>
          <div><strong>Provider:</strong> {formatStatus(appointment.meetingProvider || 'NONE')}</div>
          <div><strong>Meeting link/location:</strong> {meetingDetails(appointment)}</div>
          <div><strong>Description:</strong> {appointment.description || '—'}</div>
          <div><strong>Requested by:</strong> {appointment.createdBy ? `${appointment.createdBy.firstName || ''} ${appointment.createdBy.lastName || ''}`.trim() || appointment.createdBy.email || '—' : '—'}</div>
          <div><strong>Created:</strong> {formatDateTime(appointment.createdAt, appointment.timezone)}</div>
          {appointment.cancelledAt ? <div><strong>Cancelled:</strong> {formatDateTime(appointment.cancelledAt, appointment.timezone)}{appointment.cancellationReason ? ` — ${appointment.cancellationReason}` : ''}</div> : null}
          {appointment.rescheduledFrom ? <div><strong>Rescheduled from:</strong> {typeof appointment.rescheduledFrom === 'object' ? appointment.rescheduledFrom.title || appointment.rescheduledFrom._id : appointment.rescheduledFrom}</div> : null}
          {appointment.rescheduledTo ? <div><strong>Replacement appointment:</strong> {typeof appointment.rescheduledTo === 'object' ? appointment.rescheduledTo.title || appointment.rescheduledTo._id : appointment.rescheduledTo}</div> : null}
        </div>
      </div>
    </div>
  );
}

function ScheduleModal({ open, onClose, relationship, mode, initialAppointment, onSubmitted }) {
  const [step, setStep] = useState(1);
  const [date, setDate] = useState(tomorrowDateValue());
  const [availability, setAvailability] = useState(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState('');
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [form, setForm] = useState(emptyForm());
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setDate(tomorrowDateValue());
    setAvailability(null);
    setSlotsError('');
    setSelectedSlot(null);
    setSubmitError('');
    setSubmitting(false);
    setForm(initialAppointment ? {
      title: initialAppointment.title || '',
      description: initialAppointment.description || '',
      durationMinutes: initialAppointment.durationMinutes || 60,
      meetingType: initialAppointment.meetingType || 'VIRTUAL',
      meetingProvider: initialAppointment.meetingProvider || 'TEAMS',
      meetingLink: initialAppointment.meetingLink || '',
      location: initialAppointment.location || '',
    } : emptyForm());
  }, [open, initialAppointment]);

  const loadSlots = useCallback(async () => {
    if (!relationship?.id || !date) return;
    setSlotsLoading(true);
    setSlotsError('');
    setSelectedSlot(null);
    try {
      const data = await appointmentService.getMenteeAppointmentAvailability(relationship.id, { date });
      setAvailability(data.availability);
    } catch (err) {
      setAvailability(null);
      setSlotsError(appointmentError(err, 'Unable to load availability.'));
    } finally {
      setSlotsLoading(false);
    }
  }, [relationship?.id, date]);

  useEffect(() => {
    if (open && step === 1) {
      loadSlots();
    }
  }, [open, step, loadSlots]);

  if (!open) return null;

  const mentorName = relationship?.mentor ? `${relationship.mentor.firstName || ''} ${relationship.mentor.lastName || ''}`.trim() : 'your mentor';
  const timezone = availability?.timeZone || selectedSlot?.timezone || 'mentor timezone';

  function updateForm(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function validateDetails() {
    if (!form.title.trim()) return 'Title is required.';
    if (form.title.trim().length < 3) return 'Title must be at least 3 characters.';
    if (!form.durationMinutes) return 'Duration is required.';
    if (form.meetingType === 'VIRTUAL' && !form.meetingLink.trim()) return 'Meeting link is required for virtual appointments.';
    if (form.meetingType === 'IN_PERSON' && !form.location.trim()) return 'Location is required for in-person appointments.';
    if (!selectedSlot) return 'Please select an available time slot.';
    return '';
  }

  async function submit() {
    const validationError = validateDetails();
    if (validationError) {
      setSubmitError(validationError);
      return;
    }
    setSubmitting(true);
    setSubmitError('');
    const payload = {
      title: form.title.trim(),
      description: form.description.trim(),
      durationMinutes: Number(form.durationMinutes),
      scheduledStart: selectedSlot.scheduledStart,
      meetingType: form.meetingType,
      meetingProvider: form.meetingType === 'VIRTUAL' ? form.meetingProvider : 'NONE',
      meetingLink: form.meetingType === 'VIRTUAL' ? form.meetingLink.trim() : '',
      location: form.meetingType === 'IN_PERSON' ? form.location.trim() : (form.meetingType === 'OTHER' ? form.location.trim() : ''),
    };
    try {
      if (mode === 'reschedule') {
        await appointmentService.rescheduleMenteeAppointment(relationship.id, initialAppointment._id, {
          ...payload,
          cancellationReason: 'Rescheduled by mentee',
        });
      } else {
        await appointmentService.createMenteeAppointment(relationship.id, payload);
      }
      onSubmitted(mode === 'reschedule' ? 'Appointment reschedule request submitted.' : 'Appointment request submitted. Waiting for mentor confirmation.');
      onClose();
    } catch (err) {
      const msg = appointmentError(err, 'Unable to submit appointment request.');
      setSubmitError(msg);
      if (/no longer available|conflict|already|overlap/i.test(msg)) {
        setStep(1);
        loadSlots();
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="appointment-modal-backdrop" role="dialog" aria-modal="true">
      <div className="appointment-modal">
        <div className="appointment-modal-header">
          <div>
            <h2>{mode === 'reschedule' ? 'Reschedule Appointment' : 'Schedule Appointment'}</h2>
            <p style={{ margin: '0.35rem 0 0', color: '#6b4c57' }}>
              {mode === 'reschedule' ? 'Select a new available time. The original appointment will be marked rescheduled.' : `Request a session with ${mentorName}.`}
            </p>
          </div>
          <button type="button" className="button-secondary" onClick={onClose}>Close</button>
        </div>

        {submitError ? <div className="appointment-notice error" style={{ marginBottom: '1rem' }}>{submitError}</div> : null}

        {step === 1 ? (
          <div className="appointment-form-grid">
            <label>
              Select date
              <input type="date" value={date} min={tomorrowDateValue()} onChange={(e) => setDate(e.target.value)} />
            </label>
            <div style={{ color: '#6b4c57', fontWeight: 600 }}>Available times · {timezone}</div>
            {slotsLoading ? <div className="appointment-notice info">Loading availability...</div> : null}
            {slotsError ? <div className="appointment-notice error">{slotsError}</div> : null}
            {!slotsLoading && !slotsError && availability && !availability.availabilityConfigured ? (
              <div className="appointment-notice info">Your mentor has not configured availability yet.</div>
            ) : null}
            {!slotsLoading && !slotsError && availability?.availabilityConfigured && availability.slots?.length === 0 ? (
              <div className="appointment-notice info">No available slots for this date. Please choose another date.</div>
            ) : null}
            {!slotsLoading && availability?.slots?.length ? (
              <div className="availability-slots">
                {availability.slots.map((slot) => (
                  <button
                    key={slot.scheduledStart}
                    type="button"
                    className={`availability-slot ${selectedSlot?.scheduledStart === slot.scheduledStart ? 'selected' : ''}`}
                    onClick={() => setSelectedSlot(slot)}
                  >
                    {formatSlot(slot)}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="appointment-actions">
              <button type="button" className="button-primary" disabled={!selectedSlot} onClick={() => { setSubmitError(''); setStep(2); }}>Continue</button>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="appointment-form-grid">
            <div className="appointment-notice info">Selected: {formatDateTime(selectedSlot?.scheduledStart, timezone)} ({timezone})</div>
            <label>Title<input value={form.title} onChange={(e) => updateForm('title', e.target.value)} maxLength={120} /></label>
            <label>Description<textarea value={form.description} onChange={(e) => updateForm('description', e.target.value)} maxLength={2000} /></label>
            <div className="appointment-inline-fields">
              <label>Duration
                <select value={form.durationMinutes} onChange={(e) => updateForm('durationMinutes', Number(e.target.value))}>
                  {DURATION_OPTIONS.map((d) => <option key={d} value={d}>{d} minutes</option>)}
                </select>
              </label>
              <label>Meeting type
                <select value={form.meetingType} onChange={(e) => updateForm('meetingType', e.target.value)}>
                  {MEETING_TYPES.map((t) => <option key={t} value={t}>{formatStatus(t)}</option>)}
                </select>
              </label>
            </div>
            {form.meetingType === 'VIRTUAL' ? (
              <div className="appointment-inline-fields">
                <label>Meeting provider
                  <select value={form.meetingProvider} onChange={(e) => updateForm('meetingProvider', e.target.value)}>
                    {MEETING_PROVIDERS.map((p) => <option key={p} value={p}>{formatStatus(p)}</option>)}
                  </select>
                </label>
                <label>Meeting link<input value={form.meetingLink} onChange={(e) => updateForm('meetingLink', e.target.value)} placeholder="https://..." /></label>
              </div>
            ) : null}
            {form.meetingType === 'IN_PERSON' ? (
              <label>Location<input value={form.location} onChange={(e) => updateForm('location', e.target.value)} /></label>
            ) : null}
            {form.meetingType === 'OTHER' ? (
              <label>Location / details (optional)<input value={form.location} onChange={(e) => updateForm('location', e.target.value)} /></label>
            ) : null}
            <div className="appointment-actions">
              <button type="button" className="button-secondary" onClick={() => setStep(1)}>Back</button>
              <button type="button" className="button-primary" onClick={() => { const err = validateDetails(); if (err) { setSubmitError(err); return; } setSubmitError(''); setStep(3); }}>Review</button>
            </div>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="appointment-form-grid">
            <div className="appointment-review">
              <div><strong>Mentor:</strong> {mentorName}</div>
              <div><strong>Date/time:</strong> {formatDateTime(selectedSlot?.scheduledStart, timezone)}</div>
              <div><strong>Timezone:</strong> {timezone}</div>
              <div><strong>Duration:</strong> {form.durationMinutes} minutes</div>
              <div><strong>Title:</strong> {form.title}</div>
              <div><strong>Description:</strong> {form.description || '—'}</div>
              <div><strong>Meeting type:</strong> {formatStatus(form.meetingType)}</div>
              <div><strong>Provider:</strong> {form.meetingType === 'VIRTUAL' ? formatStatus(form.meetingProvider) : '—'}</div>
              <div><strong>Meeting details:</strong> {form.meetingType === 'VIRTUAL' ? form.meetingLink || '—' : form.meetingType === 'IN_PERSON' ? form.location || '—' : form.location || '—'}</div>
            </div>
            <div className="appointment-notice info">Submitting will create a {mode === 'reschedule' ? 'replacement request' : 'request'}. It is not confirmed until your mentor confirms it.</div>
            <div className="appointment-actions">
              <button type="button" className="button-secondary" onClick={() => setStep(2)} disabled={submitting}>Back</button>
              <button type="button" className="button-primary" onClick={submit} disabled={submitting}>{submitting ? 'Submitting...' : mode === 'reschedule' ? 'Submit Reschedule Request' : 'Request Appointment'}</button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function MenteeAppointmentsPage() {
  const { id: relationshipIdParam } = useParams();
  const [relationships, setRelationships] = useState([]);
  const [selectedRelationshipId, setSelectedRelationshipId] = useState(relationshipIdParam || '');
  const [relationship, setRelationship] = useState(null);
  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [relationshipsLoading, setRelationshipsLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [scheduleMessage, setScheduleMessage] = useState('');
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleSelectionOpen, setScheduleSelectionOpen] = useState(false);
  const [schedulePending, setSchedulePending] = useState(false);
  const [rescheduleTarget, setRescheduleTarget] = useState(null);
  const [detail, setDetail] = useState(null);
  const [actionBusy, setActionBusy] = useState('');
  const autoOpenedRelationshipId = useRef('');

  useEffect(() => {
    if (relationshipIdParam) setSelectedRelationshipId(relationshipIdParam);
  }, [relationshipIdParam]);

  const loadRelationships = useCallback(async () => {
    setRelationshipsLoading(true);
    try {
      const data = await mentorshipService.getMyMentorshipRelationships();
      const list = data.relationships || [];
      setRelationships(list);
      if (!relationshipIdParam) {
        setSelectedRelationshipId((current) => {
          if (current) return current;
          const active = list.find((r) => r.status === 'ACTIVE') || list[0];
          return active?.id || '';
        });
      }
    } catch (err) {
      setError(appointmentError(err, 'Unable to load relationships.'));
    } finally {
      setRelationshipsLoading(false);
    }
  }, [relationshipIdParam]);

  const loadData = useCallback(async () => {
    if (!selectedRelationshipId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [relData, apptData] = await Promise.all([
        mentorshipService.getMentorshipRelationship(selectedRelationshipId),
        appointmentService.getMenteeAppointments(selectedRelationshipId),
      ]);
      setRelationship(relData.relationship);
      setAppointments(apptData.appointments || []);
    } catch (err) {
      setError(appointmentError(err, 'Unable to load appointments.'));
      setRelationship(null);
      setAppointments([]);
    } finally {
      setLoading(false);
    }
  }, [selectedRelationshipId]);

  useEffect(() => { loadRelationships(); }, [loadRelationships]);
  useEffect(() => { loadData(); }, [loadData]);

  const upcoming = useMemo(() => appointments.filter((a) => UPCOMING_STATUSES.has(a.status)), [appointments]);
  const history = useMemo(() => appointments.filter((a) => HISTORY_STATUSES.has(a.status)), [appointments]);
  const canSchedule = relationship?.status === 'ACTIVE';
  const schedulableRelationships = useMemo(() => relationships.filter((r) => r.status === 'ACTIVE'), [relationships]);
  const activeRelationships = useMemo(() => relationships.filter((r) => r.status === 'ACTIVE' || r.status === 'ACCEPTED'), [relationships]);

  useEffect(() => {
    if (
      !relationshipIdParam
      || relationship?.id !== relationshipIdParam
      || relationship.status !== 'ACTIVE'
      || autoOpenedRelationshipId.current === relationshipIdParam
    ) {
      return;
    }

    autoOpenedRelationshipId.current = relationshipIdParam;
    setRescheduleTarget(null);
    setScheduleOpen(true);
  }, [relationship, relationshipIdParam]);

  function openBookingForRelationship(selectedRelationship) {
    setScheduleMessage('');
    setSelectedRelationshipId(selectedRelationship.id);
    setRelationship(selectedRelationship);
    setRescheduleTarget(null);
    setScheduleSelectionOpen(false);
    setScheduleOpen(true);
  }

  function beginScheduling() {
    setScheduleMessage('');
    if (schedulableRelationships.length === 0) {
      setScheduleMessage('You need an active mentorship relationship before scheduling an appointment.');
    } else if (schedulableRelationships.length === 1) {
      openBookingForRelationship(schedulableRelationships[0]);
    } else {
      setScheduleSelectionOpen(true);
    }
  }

  function handleScheduleClick() {
    if (relationshipIdParam) {
      if (canSchedule) {
        setScheduleMessage('');
        setRescheduleTarget(null);
        setScheduleOpen(true);
      }
      return;
    }

    if (relationshipsLoading) {
      setScheduleMessage('Loading your mentorship relationships…');
      setSchedulePending(true);
      return;
    }

    beginScheduling();
  }

  useEffect(() => {
    if (!schedulePending || relationshipsLoading) return;
    setSchedulePending(false);
    beginScheduling();
  }, [schedulePending, relationshipsLoading, schedulableRelationships]);

  async function handleCancel(appointment) {
    const reason = window.prompt('Cancellation reason (optional):', '') || '';
    setActionBusy(appointment._id);
    setNotice('');
    try {
      await appointmentService.cancelMenteeAppointment(selectedRelationshipId, appointment._id, { cancellationReason: reason });
      setNotice('Appointment cancelled.');
      await loadData();
    } catch (err) {
      setError(appointmentError(err, 'Unable to cancel appointment.'));
    } finally {
      setActionBusy('');
    }
  }

  return (
    <div className="mentorship-page">
      <div className="appointments-toolbar">
        <div>
          <p style={{ margin: 0, color: '#6b4c57' }}>
            {relationship?.mentor ? `Assigned mentor: ${relationship.mentor.firstName || ''} ${relationship.mentor.lastName || ''}`.trim() : 'Select a mentorship relationship to manage appointments.'}
          </p>
          {!relationshipIdParam && activeRelationships.length > 1 ? (
            <label style={{ display: 'block', marginTop: '0.6rem', color: '#4a1c2c', fontWeight: 600 }}>
              Relationship
              <select value={selectedRelationshipId} onChange={(e) => setSelectedRelationshipId(e.target.value)} style={{ marginLeft: '0.5rem', padding: '0.45rem', borderRadius: '8px', border: '1px solid #dcc5ce' }}>
                {activeRelationships.map((r) => (
                  <option key={r.id} value={r.id}>{r.mentor?.firstName} {r.mentor?.lastName} ({r.status})</option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
        <div className="appointment-actions">
          {relationshipIdParam ? <Link to="/mentee/mentor" className="button-secondary">Back to relationships</Link> : null}
          <button type="button" className="button-primary" onClick={handleScheduleClick} disabled={Boolean(relationshipIdParam) && !canSchedule}>
            Schedule Appointment
          </button>
        </div>
      </div>

      {scheduleMessage ? <div className="appointment-notice info" style={{ marginTop: '1rem' }} role="status">{scheduleMessage}</div> : null}
      {notice ? <div className="appointment-notice success" style={{ marginTop: '1rem' }}>{notice}</div> : null}
      {error ? <div className="appointment-notice error" style={{ marginTop: '1rem' }}>{error}</div> : null}
      {relationshipIdParam && !canSchedule && relationship ? <div className="appointment-notice info" style={{ marginTop: '1rem' }}>Appointments can be scheduled only for ACTIVE mentorship relationships.</div> : null}

      {loading ? <div className="appointment-notice info" style={{ marginTop: '1rem' }}>Loading appointments...</div> : (
        <div className="appointments-sections" style={{ marginTop: '1.5rem' }}>
          <section>
            <h2 style={{ color: '#4a1c2c' }}>Upcoming Appointments</h2>
            {upcoming.length === 0 ? <div className="appointment-empty">No upcoming appointments.</div> : (
              <div className="appointment-list">
                {upcoming.map((appointment) => (
                  <AppointmentCard
                    key={appointment._id}
                    appointment={appointment}
                    roleLabel="Mentor"
                    onView={setDetail}
                    actions={(
                      <>
                        {(appointment.status === 'REQUESTED' || appointment.status === 'CONFIRMED') ? (
                          <>
                            <button type="button" className="button-secondary" disabled={actionBusy === appointment._id} onClick={() => { setRescheduleTarget(appointment); setScheduleOpen(true); }}>Reschedule</button>
                            <button type="button" className="button-secondary" disabled={actionBusy === appointment._id} onClick={() => handleCancel(appointment)}>Cancel</button>
                          </>
                        ) : null}
                      </>
                    )}
                  />
                ))}
              </div>
            )}
          </section>

          <section>
            <h2 style={{ color: '#4a1c2c' }}>Appointment History</h2>
            {history.length === 0 ? <div className="appointment-empty">No appointment history yet.</div> : (
              <div className="appointment-list">
                {history.map((appointment) => (
                  <AppointmentCard
                    key={appointment._id}
                    appointment={appointment}
                    roleLabel="Mentor"
                    onView={setDetail}
                    actions={appointment.status === 'RESCHEDULED' && appointment.rescheduledTo ? (
                      <span style={{ color: '#6b4c57', fontSize: '0.9rem' }}>Replacement: {typeof appointment.rescheduledTo === 'object' ? appointment.rescheduledTo.title || 'Requested appointment' : 'Created'}</span>
                    ) : null}
                  />
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      <DetailModal appointment={detail} onClose={() => setDetail(null)} />
      {scheduleSelectionOpen ? (
        <div className="appointment-modal-backdrop" role="dialog" aria-modal="true">
          <div className="appointment-modal">
            <div className="appointment-modal-header">
              <div>
                <h2>Select Mentor</h2>
                <p style={{ margin: '0.35rem 0 0', color: '#6b4c57' }}>Choose an active mentorship relationship to schedule with.</p>
              </div>
              <button type="button" className="button-secondary" onClick={() => setScheduleSelectionOpen(false)}>Close</button>
            </div>
            <div className="appointment-form-grid">
              {schedulableRelationships.map((r) => (
                <button key={r.id} type="button" className="button button-secondary" onClick={() => openBookingForRelationship(r)}>
                  {`${r.mentor?.firstName || ''} ${r.mentor?.lastName || ''}`.trim() || 'Mentor'}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
      <ScheduleModal
        open={scheduleOpen}
        onClose={() => { setScheduleOpen(false); setRescheduleTarget(null); }}
        relationship={relationship}
        mode={rescheduleTarget ? 'reschedule' : 'create'}
        initialAppointment={rescheduleTarget}
        onSubmitted={(msg) => { setNotice(msg); setError(''); loadData(); }}
      />
    </div>
  );
}
