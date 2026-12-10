import { createHash, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { getJwtExpiresIn, getJwtSecret } from '../config/auth.js';
import { isDatabaseConnected } from '../config/database.js';
import AdminSignupLock from '../models/AdminSignupLock.js';
import User, { USER_ROLES } from '../models/User.js';
import ApiError from '../utils/ApiError.js';

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const passwordMinimumLength = 8;
const passwordMaximumBytes = 72;
const invitationCodeMinimumBytes = 32;
const invitationCodeMaximumLength = 256;
const initialAdminLockId = 'initial-admin';

function requireDatabase(databaseConnected = isDatabaseConnected) {
  if (!databaseConnected()) {
    throw new ApiError(503, 'Authentication service is temporarily unavailable.');
  }
}

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function validateEmail(email) {
  if (
    typeof email !== 'string' ||
    email.length > 254 ||
    !emailPattern.test(email.trim())
  ) {
    throw new ApiError(400, 'Please provide a valid email address.', {
      email: 'Enter a valid email address.',
    });
  }
}

function validatePassword(password) {
  if (
    typeof password !== 'string' ||
    password.length < passwordMinimumLength ||
    Buffer.byteLength(password, 'utf8') > passwordMaximumBytes
  ) {
    throw new ApiError(
      400,
      'Password must be at least 8 characters and no more than 72 bytes.',
      {
        password:
          'Use at least 8 characters. Passwords must not exceed 72 UTF-8 bytes.',
      },
    );
  }
}

function validateName(value, field) {
  if (
    typeof value !== 'string' ||
    value.trim().length === 0 ||
    value.trim().length > 80
  ) {
    throw new ApiError(400, `${field} is required and must be 80 characters or fewer.`, {
      [field === 'First name' ? 'firstName' : 'lastName']:
        `${field} is required and must be 80 characters or fewer.`,
    });
  }
}

function getInvitationCodeDigest(code) {
  return createHash('sha256').update(code, 'utf8').digest();
}

function isValidInvitationCode(code, configuredCode) {
  return timingSafeEqual(
    getInvitationCodeDigest(code),
    getInvitationCodeDigest(configuredCode),
  );
}

function toSafeUser(user) {
  return {
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function createToken(user) {
  return jwt.sign(
    { role: user.role },
    getJwtSecret(),
    {
      subject: user.id,
      expiresIn: getJwtExpiresIn(),
    },
  );
}

export async function register(
  request,
  response,
  { userModel = User, databaseConnected = isDatabaseConnected } = {},
) {
  const { firstName, lastName, email, password } = request.body ?? {};

  validateName(firstName, 'First name');
  validateName(lastName, 'Last name');
  validateEmail(email);
  validatePassword(password);
  requireDatabase(databaseConnected);

  const normalizedEmail = normalizeEmail(email);
  const existingUser = await userModel.exists({ email: normalizedEmail });
  if (existingUser) {
    throw new ApiError(409, 'An account with this email already exists.');
  }

  const user = await userModel.create({
    firstName: firstName.trim(),
    lastName: lastName.trim(),
    email: normalizedEmail,
    password,
    role: USER_ROLES.MENTEE,
  });

  response.status(201).json({
    message: 'Your account has been created. You can now log in.',
    user: toSafeUser(user),
  });
}

export async function registerAdmin(
  request,
  response,
  {
    userModel = User,
    signupLockModel = AdminSignupLock,
    databaseConnected = isDatabaseConnected,
    startSession = () => mongoose.startSession(),
    configuredInvitationCode = process.env.ADMIN_SIGNUP_INVITATION_CODE,
  } = {},
) {
  const {
    firstName,
    lastName,
    email,
    password,
    invitationCode,
  } = request.body ?? {};

  validateName(firstName, 'First name');
  validateName(lastName, 'Last name');
  validateEmail(email);
  validatePassword(password);

  if (
    typeof invitationCode !== 'string' ||
    invitationCode.length === 0 ||
    invitationCode.length > invitationCodeMaximumLength
  ) {
    throw new ApiError(400, 'Please provide a valid administrator invitation code.', {
      invitationCode: 'An invitation code is required.',
    });
  }

  if (
    typeof configuredInvitationCode !== 'string' ||
    Buffer.byteLength(configuredInvitationCode, 'utf8') < invitationCodeMinimumBytes
  ) {
    throw new ApiError(503, 'Administrator registration is not configured.');
  }

  if (!isValidInvitationCode(invitationCode, configuredInvitationCode)) {
    throw new ApiError(403, 'The administrator invitation code is invalid or has expired.');
  }

  requireDatabase(databaseConnected);

  const normalizedEmail = normalizeEmail(email);
  const session = await startSession();
  let user;
  let token;
  let existingAdminFound = false;

  try {
    await session.withTransaction(async () => {
      const usedInvitation = await signupLockModel
        .exists({ _id: initialAdminLockId })
        .session(session);
      if (usedInvitation) {
        throw new ApiError(409, 'The administrator invitation has already been used.');
      }

      const existingAdmin = await userModel
        .exists({ role: USER_ROLES.ADMIN })
        .session(session);
      if (existingAdmin) {
        await signupLockModel.create(
          [{ _id: initialAdminLockId, usedAt: new Date() }],
          { session },
        );
        existingAdminFound = true;
        return;
      }

      const existingUser = await userModel
        .exists({ email: normalizedEmail })
        .session(session);
      if (existingUser) {
        throw new ApiError(409, 'An account with this email already exists.');
      }

      await signupLockModel.create(
        [{ _id: initialAdminLockId, usedAt: new Date() }],
        { session },
      );
      [user] = await userModel.create(
        [
          {
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            email: normalizedEmail,
            password,
            role: USER_ROLES.ADMIN,
          },
        ],
        { session },
      );
      token = createToken(user);
    });
  } catch (error) {
    if (error?.code === 11000) {
      if (error.keyPattern?.email) {
        throw new ApiError(409, 'An account with this email already exists.');
      }
      throw new ApiError(409, 'The administrator invitation has already been used.');
    }
    throw error;
  } finally {
    await session.endSession();
  }

  if (existingAdminFound) {
    throw new ApiError(409, 'An administrator already exists.');
  }

  response.status(201).json({
    token,
    user: toSafeUser(user),
  });
}

export async function login(
  request,
  response,
  { userModel = User, databaseConnected = isDatabaseConnected } = {},
) {
  const { email, password } = request.body ?? {};

  validateEmail(email);
  if (
    typeof password !== 'string' ||
    password.length === 0 ||
    Buffer.byteLength(password, 'utf8') > passwordMaximumBytes
  ) {
    throw new ApiError(400, 'Please provide a valid password.', {
      password: 'Password is required and must not exceed 72 UTF-8 bytes.',
    });
  }
  requireDatabase(databaseConnected);

  const normalizedEmail = normalizeEmail(email);
  const user = await userModel
    .findOne({ email: normalizedEmail })
    .select('+password');
  if (!user || !user.isActive) {
    throw new ApiError(401, 'Email or password is incorrect.');
  }

  const passwordMatches = await user.comparePassword(password);
  if (!passwordMatches) {
    throw new ApiError(401, 'Email or password is incorrect.');
  }

  response.status(200).json({
    token: createToken(user),
    user: toSafeUser(user),
  });
}

export async function getCurrentUser(request, response) {
  if (!request.user || !mongoose.isValidObjectId(request.user.id)) {
    throw new ApiError(401, 'Authentication is required.');
  }

  response.status(200).json({ user: toSafeUser(request.user) });
}
