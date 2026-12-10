import { timingSafeEqual } from 'node:crypto';
import mongoose from 'mongoose';
import { isDatabaseConnected } from '../config/database.js';
import User, { USER_ROLES } from '../models/User.js';
import ApiError from '../utils/ApiError.js';

const confirmationValue = 'CREATE_FIRST_ADMIN';
const lockId = 'initial-production-admin';

function requireDatabase() {
  if (!isDatabaseConnected()) {
    throw new ApiError(503, 'Administrator setup is temporarily unavailable.');
  }
}

function readConfiguration() {
  if (process.env.ADMIN_BOOTSTRAP_ENABLED !== 'true') {
    throw new ApiError(404, 'Route not found.');
  }

  if (process.env.ADMIN_BOOTSTRAP_CONFIRM !== confirmationValue) {
    throw new ApiError(404, 'Route not found.');
  }

  const key = process.env.ADMIN_BOOTSTRAP_KEY;
  if (typeof key !== 'string' || Buffer.byteLength(key, 'utf8') < 32) {
    throw new ApiError(503, 'Administrator setup is not configured securely.');
  }

  const firstName = process.env.ADMIN_FIRST_NAME?.trim();
  const lastName = process.env.ADMIN_LAST_NAME?.trim();
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;

  if (!firstName || firstName.length > 80 || !lastName || lastName.length > 80) {
    throw new ApiError(503, 'Administrator setup details are incomplete.');
  }
  if (!email || email.length > 254 || email.indexOf('@') < 1 || email.lastIndexOf('.') <= email.indexOf('@') + 1 || email.includes(' ')) {
    throw new ApiError(503, 'Administrator setup details are invalid.');
  }
  const passwordBytes = Buffer.byteLength(password ?? '', 'utf8');
  if (passwordBytes < 8 || passwordBytes > 72) {
    throw new ApiError(503, 'Administrator setup password is not valid.');
  }

  return { key, firstName, lastName, email, password };
}

function matchesSecret(provided, expected) {
  if (typeof provided !== 'string') return false;
  const providedBuffer = Buffer.from(provided, 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  return providedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(providedBuffer, expectedBuffer);
}

export async function createFirstAdmin(request, response) {
  const config = readConfiguration();
  if (!matchesSecret(request.get('x-admin-bootstrap-key'), config.key)) {
    throw new ApiError(404, 'Route not found.');
  }

  requireDatabase();

  if (await User.exists({ role: USER_ROLES.ADMIN })) {
    throw new ApiError(409, 'An administrator already exists. No changes were made.');
  }
  if (await User.exists({ email: config.email })) {
    throw new ApiError(409, 'An account with the configured administrator email already exists. No changes were made.');
  }

  const lockCollection = mongoose.connection.collection('admin_bootstrap_locks');
  try {
    await lockCollection.insertOne({
      _id: lockId,
      createdAt: new Date(),
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw new ApiError(409, 'Administrator setup has already been used or is currently running.');
    }
    throw error;
  }

  let accountCreated = false;
  try {
    // Recheck after acquiring the unique lock to protect against concurrent setup attempts.
    if (await User.exists({ role: USER_ROLES.ADMIN })) {
      throw new ApiError(409, 'An administrator already exists. No changes were made.');
    }
    if (await User.exists({ email: config.email })) {
      throw new ApiError(409, 'An account with the configured administrator email already exists. No changes were made.');
    }

    const user = await User.create({
      firstName: config.firstName,
      lastName: config.lastName,
      email: config.email,
      password: config.password,
      role: USER_ROLES.ADMIN,
    });
    accountCreated = true;

    // Disable the endpoint immediately in this running process. The unique
    // database lock also prevents reuse after a process restart.
    for (const name of [
      'ADMIN_BOOTSTRAP_ENABLED',
      'ADMIN_BOOTSTRAP_CONFIRM',
      'ADMIN_BOOTSTRAP_KEY',
      'ADMIN_FIRST_NAME',
      'ADMIN_LAST_NAME',
      'ADMIN_EMAIL',
      'ADMIN_PASSWORD',
    ]) {
      delete process.env[name];
    }

    response.status(201).json({
      message: 'The initial administrator account was created successfully. Remove the temporary bootstrap environment variables now.',
      user: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        role: user.role,
        isActive: user.isActive,
      },
    });
  } catch (error) {
    if (!accountCreated) {
      try {
        await lockCollection.deleteOne({ _id: lockId });
      } catch {
        // Keep the original failure; a leftover lock requires manual investigation.
      }
    }
    throw error;
  }
}
