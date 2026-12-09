import './config/env.js';
import { validateAIMatchingConfiguration } from './config/aiMatching.js';
import cors from 'cors';
import express from 'express';
import { connectDatabase, isDatabaseConfigured } from './config/database.js';
import errorHandler from './middleware/errorHandler.js';
import authRoutes from './routes/authRoutes.js';
import healthRoutes from './routes/healthRoutes.js';
import menteeProfileRoutes from './routes/menteeProfileRoutes.js';
import mentorProfileRoutes from './routes/mentorProfileRoutes.js';
import menteeMentorshipRoutes from './routes/menteeMentorshipRoutes.js';
import mentorMentorshipRoutes from './routes/mentorMentorshipRoutes.js';
import mentorPublicRoutes from './routes/mentorPublicRoutes.js';
import mentorApplicationRoutes from './routes/mentorApplicationRoutes.js';
import menteeGoalRoutes from './routes/menteeGoalRoutes.js';
import mentorGoalRoutes from './routes/mentorGoalRoutes.js';
import menteeMatchingRoutes from './routes/menteeMatchingRoutes.js';
import menteeMessageRoutes from './routes/menteeMessageRoutes.js';
import mentorMessageRoutes from './routes/mentorMessageRoutes.js';
import menteeAppointmentRoutes from './routes/menteeAppointmentRoutes.js';
import mentorAppointmentRoutes from './routes/mentorAppointmentRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import resourceRoutes, { adminRouter as adminResourceRouter } from './routes/resourceRoutes.js';
import feedbackRoutes, { adminRouter as adminFeedbackRouter } from './routes/feedbackRoutes.js';
import reflectionRoutes, {
  adminRouter as adminReflectionRouter,
  mentorRouter as mentorReflectionRoutes,
} from './routes/reflectionRoutes.js';
import contentRoutes, { adminRouter as adminContentRouter } from './routes/contentRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import cohortRoutes from './routes/cohortRoutes.js';
import platformRoutes from './routes/platformRoutes.js';
import maintenanceGuard from './middleware/maintenanceGuard.js';
import { profilePhotoUploadDirectory } from './utils/profilePhotoStorage.js';

const app = express();
const port = Number(process.env.PORT) || 5000;
const clientOrigin = process.env.CLIENT_URL || 'http://localhost:5173';

app.use(cors({ origin: clientOrigin }));
app.use(express.json({ limit: '10kb' }));
app.use(healthRoutes);
app.use('/api', healthRoutes);
app.use('/api', platformRoutes);
app.use('/api', maintenanceGuard);
app.use(
  '/api/uploads/profile-photos',
  express.static(profilePhotoUploadDirectory, {
    fallthrough: false,
    index: false,
    maxAge: '1y',
    immutable: true,
  }),
);
app.use('/api/auth', authRoutes);
app.use('/api/mentee', menteeProfileRoutes);
app.use('/api/mentor', mentorProfileRoutes);
app.use('/api/mentee/mentorship', menteeMentorshipRoutes);
app.use('/api/mentor/mentorship', mentorMentorshipRoutes);
app.use('/api/mentee/mentorship/:relationshipId/goals', menteeGoalRoutes);
app.use('/api/mentor/mentorship/:relationshipId/goals', mentorGoalRoutes);
app.use('/api/mentee/mentorship/:relationshipId/messages', menteeMessageRoutes);
app.use('/api/mentor/mentorship/:relationshipId/messages', mentorMessageRoutes);
app.use('/api/mentee/mentorship/:relationshipId/appointments', menteeAppointmentRoutes);
app.use('/api/mentor/mentorship/:relationshipId/appointments', mentorAppointmentRoutes);
app.use('/api/mentee', menteeMatchingRoutes);
app.use('/api/mentors', mentorPublicRoutes);
app.use('/api/mentor-applications', mentorApplicationRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/resources', resourceRoutes);
app.use('/api/admin/resources', adminResourceRouter);
app.use('/api/mentorship/:relationshipId/feedback', feedbackRoutes);
app.use('/api/admin/feedback', adminFeedbackRouter);
app.use('/api/mentee/mentorship/:relationshipId/reflections', reflectionRoutes);
app.use('/api/mentor/mentorship/:relationshipId/reflections', mentorReflectionRoutes);
app.use('/api/admin/reflections', adminReflectionRouter);
app.use('/api/content', contentRoutes);
app.use('/api/admin/content', adminContentRouter);
app.use('/api', cohortRoutes);
app.use('/api/admin', adminRoutes);
app.use((request, response) => {
  response.status(404).json({ message: 'Route not found.' });
});
app.use(errorHandler);

async function startServer() {
  validateAIMatchingConfiguration();
  if (isDatabaseConfigured()) {
    await connectDatabase();
  } else {
    console.info('MONGO_URI is not configured; starting without MongoDB.');
  }

  app.listen(port, '0.0.0.0', () => {
    console.info(`Mentorship Academy API listening on http://localhost:${port}`);
  });
}

startServer();
