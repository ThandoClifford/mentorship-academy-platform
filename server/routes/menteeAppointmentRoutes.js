import { Router } from 'express';
import {
  cancelMenteeAppointment,
  createMenteeAppointment,
  getMenteeAppointment,
  getMenteeAvailability,
  listMenteeAppointments,
  rescheduleMenteeAppointment,
} from '../controllers/appointmentController.js';
import requireAuth from '../middleware/requireAuth.js';
import requireRole from '../middleware/requireRole.js';
import asyncHandler from '../utils/asyncHandler.js';

const router = Router({ mergeParams: true });

router.use(requireAuth, requireRole('MENTEE'));
router.get('/availability', asyncHandler(getMenteeAvailability));
router.get('/', asyncHandler(listMenteeAppointments));
router.post('/', asyncHandler(createMenteeAppointment));
router.get('/:appointmentId', asyncHandler(getMenteeAppointment));
router.patch('/:appointmentId/cancel', asyncHandler(cancelMenteeAppointment));
router.patch('/:appointmentId/reschedule', asyncHandler(rescheduleMenteeAppointment));

export default router;
