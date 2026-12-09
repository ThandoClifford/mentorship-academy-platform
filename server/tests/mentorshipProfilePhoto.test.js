import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { after, before, test } from 'node:test';
import '../config/env.js';
import MenteeProfile from '../models/MenteeProfile.js';
import MentorProfile from '../models/MentorProfile.js';
import MentorshipRelationship from '../models/MentorshipRelationship.js';
import User, { USER_ROLES } from '../models/User.js';
import { getMenteeRelationships } from '../services/mentorshipService.js';

let connected = false;

async function createUser(key, role) {
  return User.create({
    firstName: 'Profile',
    lastName: `Photo ${key}`,
    email: `${key}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}@example.test`,
    password: 'LocalTestPassword123!',
    role,
    isActive: true,
  });
}

before(async () => {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI must be configured for mentorship profile-photo tests.');
  const uri = new URL(process.env.MONGO_URI);
  const host = uri.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error('Mentorship profile-photo tests are restricted to a loopback MongoDB host.');
  }
  const originalDatabase = decodeURIComponent(uri.pathname.split('/').filter(Boolean)[0] || '');
  if (uri.username && !uri.searchParams.has('authSource')) {
    uri.searchParams.set('authSource', originalDatabase || 'admin');
  }
  uri.pathname = `/tma_mentorship_photo_test_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  await mongoose.connect(uri.toString(), { serverSelectionTimeoutMS: 10000 });
  connected = true;
  await Promise.all([
    MenteeProfile.init(),
    MentorProfile.init(),
    MentorshipRelationship.init(),
    User.init(),
  ]);
});

after(async () => {
  if (!connected) return;
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('mentee relationship data includes each participant profilePhoto', async () => {
  const mentee = await createUser('mentee', USER_ROLES.MENTEE);
  const mentor = await createUser('mentor', USER_ROLES.MENTOR);
  const menteePhoto = '/api/uploads/profile-photos/mentee-photo.png';
  const mentorPhoto = '/api/uploads/profile-photos/mentor-photo.jpg';
  await Promise.all([
    MenteeProfile.create({ user: mentee._id, profilePhoto: menteePhoto }),
    MentorProfile.create({ user: mentor._id, profilePhoto: mentorPhoto }),
    MentorshipRelationship.create({
      mentee: mentee._id,
      mentor: mentor._id,
      requestedBy: mentee._id,
      status: 'ACTIVE',
      adminApprovalStatus: 'NOT_REQUIRED',
      startedAt: new Date(),
    }),
  ]);

  const relationships = await getMenteeRelationships(mentee._id);

  assert.equal(relationships.length, 1);
  assert.equal(relationships[0].mentor.profilePhoto, mentorPhoto);
  assert.equal(relationships[0].mentee.profilePhoto, menteePhoto);
});
