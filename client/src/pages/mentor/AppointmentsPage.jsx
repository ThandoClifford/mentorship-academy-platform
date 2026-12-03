import { useCallback, useEffect, useMemo, useState } from 'react';
import * as appointmentService from '../../services/appointmentService.js';
import * as mentorshipService from '../../services/mentorshipService.js';
import '../../styles/appointments.css';

const MEETING_TYPES = ['VIRTUAL', 'IN_PERSON', 'PHONE', 'OTHER'];
const MEETING_PROVIDERS = ['NONE', 'TEAMS', 'ZOOM', 'GOOGLE_MEET', 'WHATSAPP', 'OTHER'];
const DURATION_OPTIONS = [30, 45, 60, 90];

function formatStatus(status) {
  return String(status || '').replace(/_/g, ' ');
}

function statusMessage(status) {
  switch (status) {
    case 'REQUESTED':
      return 'This appointment is waiting for your confirmation.';
    case 'CONFIRMED':
      return 'This appointment is confirmed.';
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
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: timeZone || undefined }).format(date);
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

function personName(user) {
  return user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email || '—' : '—';
}

function AppointmentStatus({ status }) {
  return <span className={`appointment-status status-${String(status || '').toLowerCase()}`}>{formatStatus(status)}</span>;
}

function DetailModal({ appointment, onClose }) {
  if (!appointment) return null;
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
          <div><strong>Mentee:</strong> {personName(appointment.mentee)}</div>
          <div><strong>Mentor:</strong> {personName(appointment.mentor)}</div>
          <div><strong>Date/time:</strong> {formatDateTime(appointment.scheduledStart, appointment.timezone)} - {formatDateTime(appointment.scheduledEnd, appointment.timezone)}</div>
          <div><strong>Timezone:</strong> {appointment.timezone || '—'}</div>
          <div><strong>Duration:</strong> {appointment.durationMinutes} minutes</div>
          <div><strong>Meeting type:</strong> {formatStatus(appointment.meetingType)}</div>
          <div><strong>Provider:</strong> {formatStatus(appointment.meetingProvider || 'NONE')}</div>
          <div><strong>Meeting details:</strong> {meetingDetails(appointment)}</div>
          <div><strong>Description:</strong> {appointment.description || '—'}</div>
          <div><strong>Created:</strong> {formatDateTime(appointment.createdAt, appointment.timezone)}</div>
          {appointment.cancelledAt ? <div><strong>Cancelled:</strong> {formatDateTime(appointment.cancelledAt, appointment.timezone)}{appointment.cancellationReason ? ` — ${appointment.cancellationReason}` : ''}</div> : null}
          {appointment.rescheduledFrom ? <div><strong>Rescheduled from:</strong> {typeof appointment.rescheduledFrom === 'object' ? appointment.rescheduledFrom.title || appointment.rescheduledFrom._id : appointment.rescheduledFrom}</div> : null}
          {appointment.rescheduledTo ? <div><strong>Replacement appointment:</strong> {typeof appointment.rescheduledTo === 'object' ? appointment.rescheduledTo.title || appointment.rescheduledTo._id : appointment.rescheduledTo}</div> : null}
        </div>
      </div>
    </div>
  );
}

function RescheduleModal({ open, onClose, appointment, onSubmitted }) {
  const [step, setStep] = useState(1);
  const [date, setDate] = useState(tomorrowDateValue());
  const [availability, setAvailability] = useState(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState('');
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [form, setForm] = useState({ title: '', description: '', durationMinutes: 60, meetingType: 'VIRTUAL', meetingProvider: 'TEAMS', meetingLink: '', location: '' });
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open || !appointment) return;
    setStep(1);
    setDate(tomorrowDateValue());
    setAvailability(null);
    setSlotsError('');
    setSelectedSlot(null);
    setSubmitError('');
    setSubmitting(false);
    setForm({
      title: appointment.title || '',
      description: appointment.description || '',
      durationMinutes: appointment.durationMinutes || 60,
      meetingType: appointment.meetingType || 'VIRTUAL',
      meetingProvider: appointment.meetingProvider || 'TEAMS',
      meetingLink: appointment.meetingLink || '',
      location: appointment.location || '',
    });
  }, [open, appointment]);

  const relationshipId = appointment?.relationship?._id || appointment?.relationship;
  const loadSlots = useCallback(async () => {
    if (!relationshipId || !date) return;
    setSlotsLoading(true);
    setSlotsError('');
    setSelectedSlot(null);
    try {
      const data = await appointmentService.getMentorAppointmentAvailability(relationshipId, { date });
      setAvailability(data.availability);
    } catch (err) {
      setAvailability(null);
      setSlotsError(appointmentError(err, 'Unable to load availability.'));
    } finally {
      setSlotsLoading(false);
    }
  }, [relationshipId, date]);

  useEffect(() => { if (open && step === 1) loadSlots(); }, [open, step, loadSlots]);
  if (!open || !appointment) return null;

  const timezone = availability?.timeZone || selectedSlot?.timezone || appointment.timezone || 'mentor timezone';

  function updateForm(key, value) { setForm((prev) => ({ ...prev, [key]: value })); }
  function validateDetails() {
    if (!form.title.trim()) return 'Title is required.';
    if (!selectedSlot) return 'Please select an available time slot.';
    if (form.meetingType === 'VIRTUAL' && !form.meetingLink.trim()) return 'Meeting link is required for virtual appointments.';
    if (form.meetingType === 'IN_PERSON' && !form.location.trim()) return 'Location is required for in-person appointments.';
    return '';
  }

  async function submit() {
    const validationError = validateDetails();
    if (validationError) { setSubmitError(validationError); return; }
    setSubmitting(true);
    setSubmitError('');
    try {
      await appointmentService.rescheduleMentorAppointment(relationshipId, appointment._id, {
        title: form.title.trim(),
        description: form.description.trim(),
        durationMinutes: Number(form.durationMinutes),
        scheduledStart: selectedSlot.scheduledStart,
        meetingType: form.meetingType,
        meetingProvider: form.meetingType === 'VIRTUAL' ? form.meetingProvider : 'NONE',
        meetingLink: form.meetingType === 'VIRTUAL' ? form.meetingLink.trim() : '',
        location: form.meetingType === 'IN_PERSON' ? form.location.trim() : (form.meetingType === 'OTHER' ? form.location.trim() : ''),
        cancellationReason: 'Rescheduled by mentor',
      });
      onSubmitted('Reschedule request submitted. The original appointment is marked rescheduled.');
      onClose();
    } catch (err) {
      const msg = appointmentError(err, 'Unable to reschedule appointment.');
      setSubmitError(msg);
      if (/no longer available|conflict|already|overlap/i.test(msg)) { setStep(1); loadSlots(); }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="appointment-modal-backdrop" role="dialog" aria-modal="true">
      <div className="appointment-modal">
        <div className="appointment-modal-header">
          <div>
            <h2>Reschedule Appointment</h2>
            <p style={{ margin: '0.35rem 0 0', color: '#6b4c57' }}>Select a new time. The original appointment will be preserved as RESCHEDULED.</p>
          </div>
          <button type="button" className="button-secondary" onClick={onClose}>Close</button>
        </div>
        {submitError ? <div className="appointment-notice error" style={{ marginBottom: '1rem' }}>{submitError}</div> : null}
        {step === 1 ? (
          <div className="appointment-form-grid">
            <label>Select date<input type="date" value={date} min={tomorrowDateValue()} onChange={(e) => setDate(e.target.value)} /></label>
            <div style={{ color: '#6b4c57', fontWeight: 600 }}>Available times · {timezone}</div>
            {slotsLoading ? <div className="appointment-notice info">Loading availability...</div> : null}
            {slotsError ? <div className="appointment-notice error">{slotsError}</div> : null}
            {!slotsLoading && !slotsError && availability && !availability.availabilityConfigured ? <div className="appointment-notice info">No availability configured.</div> : null}
            {!slotsLoading && !slotsError && availability?.availabilityConfigured && availability.slots?.length === 0 ? <div className="appointment-notice info">No available slots for this date.</div> : null}
            {!slotsLoading && availability?.slots?.length ? (
              <div className="availability-slots">
                {availability.slots.map((slot) => (
                  <button key={slot.scheduledStart} type="button" className={`availability-slot ${selectedSlot?.scheduledStart === slot.scheduledStart ? 'selected' : ''}`} onClick={() => setSelectedSlot(slot)}>
                    {formatSlot(slot)}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="appointment-actions"><button type="button" className="button-primary" disabled={!selectedSlot} onClick={() => setStep(2)}>Continue</button></div>
          </div>
        ) : null}
        {step === 2 ? (
          <div className="appointment-form-grid">
            <label>Title<input value={form.title} onChange={(e) => updateForm('title', e.target.value)} maxLength={120} /></label>
            <label>Description<textarea value={form.description} onChange={(e) => updateForm('description', e.target.value)} maxLength={2000} /></label>
            <div className="appointment-inline-fields">
              <label>Duration<select value={form.durationMinutes} onChange={(e) => updateForm('durationMinutes', Number(e.target.value))}>{DURATION_OPTIONS.map((d) => <option key={d} value={d}>{d} minutes</option>)}</select></label>
              <label>Meeting type<select value={form.meetingType} onChange={(e) => updateForm('meetingType', e.target.value)}>{MEETING_TYPES.map((t) => <option key={t} value={t}>{formatStatus(t)}</option>)}</select></label>
            </div>
            {form.meetingType === 'VIRTUAL' ? (
              <div className="appointment-inline-fields">
                <label>Meeting provider<select value={form.meetingProvider} onChange={(e) => updateForm('meetingProvider', e.target.value)}>{MEETING_PROVIDERS.map((p) => <option key={p} value={p}>{formatStatus(p)}</option>)}</select></label>
                <label>Meeting link<input value={form.meetingLink} onChange={(e) => updateForm('meetingLink', e.target.value)} /></label>
              </div>
            ) : null}
            {form.meetingType === 'IN_PERSON' ? <label>Location<input value={form.location} onChange={(e) => updateForm('location', e.target.value)} /></label> : null}
            {form.meetingType === 'OTHER' ? <label>Location / details (optional)<input value={form.location} onChange={(e) => updateForm('location', e.target.value)} /></label> : null}
            <div className="appointment-actions">
              <button type="button" className="button-secondary" onClick={() => setStep(1)}>Back</button>
              <button type="button" className="button-primary" onClick={() => { const err = validateDetails(); if (err) { setSubmitError(err); return; } setSubmitError(''); setStep(3); }}>Review</button>
            </div>
          </div>
        ) : null}
        {step === 3 ? (
          <div className="appointment-form-grid">
            <div className="appointment-review">
              <div><strong>Mentee:</strong> {personName(appointment.mentee)}</div>
              <div><strong>Date/time:</strong> {formatDateTime(selectedSlot?.scheduledStart, timezone)}</div>
              <div><strong>Timezone:</strong> {timezone}</div>
              <div><strong>Duration:</strong> {form.durationMinutes} minutes</div>
              <div><strong>Title:</strong> {form.title}</div>
              <div><strong>Meeting:</strong> {formatStatus(form.meetingType)} {form.meetingType === 'VIRTUAL' ? `· ${form.meetingLink}` : form.location || ''}</div>
            </div>
            <div className="appointment-actions">
              <button type="button" className="button-secondary" onClick={() => setStep(2)} disabled={submitting}>Back</button>
              <button type="button" className="button-primary" onClick={submit} disabled={submitting}>{submitting ? 'Submitting...' : 'Submit Reschedule Request'}</button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function MentorAppointmentsPage() {
  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState('');
  const [detail, setDetail] = useState(null);
  const [rescheduleTarget, setRescheduleTarget] = useState(null);

  const loadAppointments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const relData = await mentorshipService.getMentorMentorshipRelationships();
      const relationships = relData.relationships || [];
      const results = await Promise.all(relationships.map(async (rel) => {
        try {
          const data = await appointmentService.getMentorAppointments(rel._id);
          return data.appointments || [];
        } catch {
          return [];
        }
      }));
      const flat = results.flat().sort((a, b) => new Date(a.scheduledStart) - new Date(b.scheduledStart));
      setAppointments(flat);
    } catch (err) {
      setError(appointmentError(err, 'Unable to load appointments.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadAppointments(); }, [loadAppointments]);

  const pending = useMemo(() => appointments.filter((a) => a.status === 'REQUESTED'), [appointments]);
  const confirmed = useMemo(() => appointments.filter((a) => a.status === 'CONFIRMED'), [appointments]);
  const history = useMemo(() => appointments.filter((a) => ['COMPLETED', 'CANCELLED', 'RESCHEDULED', 'NO_SHOW'].includes(a.status)), [appointments]);

  async function runAction(appointment, action, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusyId(appointment._id);
    setError('');
    setNotice('');
    try {
      const relationshipId = appointment.relationship?._id || appointment.relationship;
      if (action === 'confirm') await appointmentService.confirmMentorAppointment(relationshipId, appointment._id);
      if (action === 'complete') await appointmentService.completeMentorAppointment(relationshipId, appointment._id);
      if (action === 'cancel') {
        const reason = window.prompt('Cancellation reason (optional):', '') || '';
        await appointmentService.cancelMentorAppointment(relationshipId, appointment._id, { cancellationReason: reason });
      }
      setNotice(action === 'confirm' ? 'Appointment confirmed.' : action === 'complete' ? 'Appointment marked completed.' : 'Appointment cancelled.');
      await loadAppointments();
    } catch (err) {
      setError(appointmentError(err, `Unable to ${action} appointment.`));
    } finally {
      setBusyId('');
    }
  }

  function renderCard(appointment, actions) {
    return (
      <article key={appointment._id} className="appointment-card">
        <div className="appointment-card-header">
          <div>
            <h3>{appointment.title}</h3>
            <div className="appointment-meta">
              <div><strong>Mentee:</strong> {personName(appointment.mentee)}</div>
              <div><strong>When:</strong> {formatDateTime(appointment.scheduledStart, appointment.timezone)} ({appointment.timezone || '—'})</div>
              <div><strong>Duration:</strong> {appointment.durationMinutes} min</div>
              <div><strong>Meeting:</strong> {formatStatus(appointment.meetingType)}{appointment.meetingProvider && appointment.meetingProvider !== 'NONE' ? ` · ${formatStatus(appointment.meetingProvider)}` : ''}</div>
              <div><strong>Details:</strong> {meetingDetails(appointment)}</div>
              {appointment.description ? <div><strong>Description:</strong> {appointment.description}</div> : null}
            </div>
          </div>
          <AppointmentStatus status={appointment.status} />
        </div>
        <div className="appointment-actions">
          <button type="button" className="button-secondary" onClick={() => setDetail(appointment)}>View details</button>
          {actions}
        </div>
      </article>
    );
  }

  return (
    <div className="mentorship-page">
      {notice ? <div className="appointment-notice success" style={{ marginBottom: '1rem' }}>{notice}</div> : null}
      {error ? <div className="appointment-notice error" style={{ marginBottom: '1rem' }}>{error}</div> : null}
      {loading ? <div className="appointment-notice info">Loading appointments...</div> : (
        <div className="appointments-sections">
          <section>
            <h2 style={{ color: '#4a1c2c' }}>Pending Requests</h2>
            {pending.length === 0 ? <div className="appointment-empty">No pending appointment requests.</div> : (
              <div className="appointment-list">
                {pending.map((appointment) => renderCard(appointment, (
                  <>
                    <button type="button" className="button-primary" disabled={busyId === appointment._id} onClick={() => runAction(appointment, 'confirm')}>Confirm</button>
                    <button type="button" className="button-secondary" disabled={busyId === appointment._id} onClick={() => setRescheduleTarget(appointment)}>Reschedule</button>
                    <button type="button" className="button-secondary" disabled={busyId === appointment._id} onClick={() => runAction(appointment, 'cancel')}>Cancel</button>
                  </>
                )))}
              </div>
            )}
          </section>

          <section>
            <h2 style={{ color: '#4a1c2c' }}>Upcoming Confirmed</h2>
            {confirmed.length === 0 ? <div className="appointment-empty">No confirmed upcoming appointments.</div> : (
              <div className="appointment-list">
                {confirmed.map((appointment) => renderCard(appointment, (
                  <>
                    <button type="button" className="button-primary" disabled={busyId === appointment._id} onClick={() => runAction(appointment, 'complete', 'Mark this appointment as completed?')}>Complete</button>
                    <button type="button" className="button-secondary" disabled={busyId === appointment._id} onClick={() => setRescheduleTarget(appointment)}>Reschedule</button>
                    <button type="button" className="button-secondary" disabled={busyId === appointment._id} onClick={() => runAction(appointment, 'cancel')}>Cancel</button>
                  </>
                )))}
              </div>
            )}
          </section>

          <section>
            <h2 style={{ color: '#4a1c2c' }}>History</h2>
            {history.length === 0 ? <div className="appointment-empty">No appointment history yet.</div> : (
              <div className="appointment-list">
                {history.map((appointment) => renderCard(appointment, appointment.status === 'RESCHEDULED' && appointment.rescheduledTo ? (
                  <span style={{ color: '#6b4c57', fontSize: '0.9rem' }}>Replacement: {typeof appointment.rescheduledTo === 'object' ? appointment.rescheduledTo.title || 'Requested appointment' : 'Created'}</span>
                ) : null))}
              </div>
            )}
          </section>
        </div>
      )}

      <DetailModal appointment={detail} onClose={() => setDetail(null)} />
      <RescheduleModal
        open={Boolean(rescheduleTarget)}
        appointment={rescheduleTarget}
        onClose={() => setRescheduleTarget(null)}
        onSubmitted={(msg) => { setNotice(msg); setError(''); loadAppointments(); }}
      />
    </div>
  );
}
