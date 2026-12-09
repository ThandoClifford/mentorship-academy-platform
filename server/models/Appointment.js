import mongoose from 'mongoose';

export const APPOINTMENT_STATUSES = Object.freeze([
  'REQUESTED',
  'CONFIRMED',
  'COMPLETED',
  'CANCELLED',
  'RESCHEDULED',
]);

export const APPOINTMENT_MEETING_TYPES = Object.freeze([
  'VIRTUAL',
  'IN_PERSON',
  'PHONE',
  'OTHER',
]);

export const APPOINTMENT_MEETING_PROVIDERS = Object.freeze([
  'NONE',
  'TEAMS',
  'ZOOM',
  'GOOGLE_MEET',
  'WHATSAPP',
  'OTHER',
]);

export const ACTIVE_APPOINTMENT_STATUSES = Object.freeze(['REQUESTED', 'CONFIRMED']);

const appointmentSchema = new mongoose.Schema(
  {
    relationship: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MentorshipRelationship',
      required: true,
      index: true,
    },
    cohort: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Cohort',
      default: null,
      index: true,
    },
    mentee: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    mentor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: '',
    },
    scheduledStart: {
      type: Date,
      required: true,
    },
    scheduledEnd: {
      type: Date,
      required: true,
    },
    durationMinutes: {
      type: Number,
      required: true,
      min: 15,
      max: 180,
    },
    timezone: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    meetingType: {
      type: String,
      enum: APPOINTMENT_MEETING_TYPES,
      required: true,
    },
    meetingProvider: {
      type: String,
      enum: APPOINTMENT_MEETING_PROVIDERS,
      default: 'NONE',
    },
    meetingLink: {
      type: String,
      trim: true,
      maxlength: 2048,
      default: '',
    },
    calendarIntegration: {
      graphEventId: { type: String, default: '' },
      teamsMeetingId: { type: String, default: '' },
      organizerUserId: { type: String, default: '' },
      syncStatus: {
        type: String,
        enum: [
          'NOT_REQUIRED',
          'PENDING',
          'SYNCING',
          'SYNCED',
          'FAILED',
          'CANCEL_PENDING',
          'CANCELING',
          'CANCELLED',
          'CANCEL_FAILED',
        ],
        default: 'NOT_REQUIRED',
      },
      lastSyncedAt: { type: Date, default: null },
      lastAttemptedAt: { type: Date, default: null },
      lastErrorCode: { type: String, default: '' },
    },
    location: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    status: {
      type: String,
      enum: APPOINTMENT_STATUSES,
      default: 'REQUESTED',
      required: true,
      index: true,
    },
    requestedAt: {
      type: Date,
      default: Date.now,
    },
    confirmedAt: {
      type: Date,
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    cancellationReason: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: '',
    },
    cancelledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    rescheduledFrom: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Appointment',
      default: null,
    },
    rescheduledTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Appointment',
      default: null,
    },
  },
  { timestamps: true },
);

appointmentSchema.index({ relationship: 1, scheduledStart: -1 });
appointmentSchema.index({ mentor: 1, status: 1, scheduledStart: 1, scheduledEnd: 1 });
appointmentSchema.index({ mentee: 1, status: 1, scheduledStart: 1, scheduledEnd: 1 });

appointmentSchema.path('scheduledEnd').validate(function (value) {
  if (!this.scheduledStart || !value) return true;
  return value > this.scheduledStart;
}, 'scheduledEnd must be after scheduledStart.');

const Appointment = mongoose.model('Appointment', appointmentSchema);

export default Appointment;
