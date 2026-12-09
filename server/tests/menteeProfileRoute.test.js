import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { test } from 'node:test';
import errorHandler from '../middleware/errorHandler.js';
import MenteeProfile from '../models/MenteeProfile.js';
import User from '../models/User.js';
import menteeProfileRoutes from '../routes/menteeProfileRoutes.js';

test('GET /api/mentee/profile returns a default profile and requires authentication', async () => {
  const originalReadyState = mongoose.connection.readyState;
  const originalJwtSecret = process.env.JWT_SECRET;
  const originalFindById = User.findById;
  const originalFindOneAndUpdate = MenteeProfile.findOneAndUpdate;
  const userId = new mongoose.Types.ObjectId();
  const profile = new MenteeProfile({ user: userId }).toObject();
  let updateArguments;

  process.env.JWT_SECRET = 'test-jwt-secret-for-profile-route-32-characters';
  mongoose.connection.readyState = 1;
  User.findById = async () => ({
    _id: userId,
    role: 'MENTEE',
    isActive: true,
  });
  MenteeProfile.findOneAndUpdate = (filter, update, options) => {
    updateArguments = { filter, update, options };
    return { lean: async () => profile };
  };

  const app = express();
  app.use('/api/mentee', menteeProfileRoutes);
  app.use(errorHandler);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });

  try {
    const url = `http://127.0.0.1:${server.address().port}/api/mentee/profile`;
    const unauthenticatedResponse = await fetch(url);
    assert.equal(unauthenticatedResponse.status, 401);

    const token = jwt.sign({}, process.env.JWT_SECRET, {
      subject: String(userId),
      expiresIn: '1h',
    });
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${token}` },
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.profile.user, String(userId));
    assert.equal(body.profile.bio, '');
    assert.deepEqual(body.profile.availability.days, []);
    assert.deepEqual(updateArguments, {
      filter: { user: userId },
      update: { $setOnInsert: { user: userId } },
      options: {
        new: true,
        upsert: true,
        setDefaultsOnInsert: true,
      },
    });
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    mongoose.connection.readyState = originalReadyState;
    if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwtSecret;
    User.findById = originalFindById;
    MenteeProfile.findOneAndUpdate = originalFindOneAndUpdate;
  }
});
