import '../config/env.js';
import mongoose from 'mongoose';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectDatabase } from '../config/database.js';
import User, { USER_ROLES } from '../models/User.js';

const confirmationValue = 'CREATE_FIRST_ADMIN';
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class AdminBootstrapError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AdminBootstrapError';
  }
}

export function readAdminBootstrapConfiguration(env = process.env) {
  if (env.ADMIN_BOOTSTRAP_CONFIRM !== confirmationValue) {
    throw new AdminBootstrapError(
      `Set ADMIN_BOOTSTRAP_CONFIRM=${confirmationValue} to explicitly confirm this one-time operation.`,
    );
  }
  if (!env.MONGO_URI) {
    throw new AdminBootstrapError('MONGO_URI must be configured before bootstrapping an administrator.');
  }

  const firstName = env.ADMIN_FIRST_NAME?.trim();
  const lastName = env.ADMIN_LAST_NAME?.trim();
  const email = env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.ADMIN_PASSWORD;

  if (!firstName || firstName.length > 80) {
    throw new AdminBootstrapError('ADMIN_FIRST_NAME is required and must be 80 characters or fewer.');
  }
  if (!lastName || lastName.length > 80) {
    throw new AdminBootstrapError('ADMIN_LAST_NAME is required and must be 80 characters or fewer.');
  }
  if (!email || email.length > 254 || !emailPattern.test(email)) {
    throw new AdminBootstrapError('ADMIN_EMAIL must be a valid email address of 254 characters or fewer.');
  }
  const passwordBytes = Buffer.byteLength(password ?? '', 'utf8');
  if (passwordBytes < 8 || passwordBytes > 72) {
    throw new AdminBootstrapError('ADMIN_PASSWORD must be 8–72 UTF-8 bytes.');
  }

  return { firstName, lastName, email, password };
}

export function getSafeBootstrapFailureMessage(error) {
  if (error instanceof AdminBootstrapError) return error.message;
  return 'Administrator bootstrap failed. Check database connectivity; no credentials were logged.';
}

export async function bootstrapAdmin({
  env = process.env,
  userModel = User,
  connect = connectDatabase,
  disconnect = () => mongoose.disconnect(),
  log = console.info,
} = {}) {
  const account = readAdminBootstrapConfiguration(env);

  try {
    await connect();

    if (await userModel.exists({ email: account.email })) {
      throw new AdminBootstrapError(
        'An account with the configured ADMIN_EMAIL already exists. No changes were made.',
      );
    }

    if (await userModel.exists({ role: USER_ROLES.ADMIN })) {
      throw new AdminBootstrapError(
        'An administrator already exists. This bootstrap process can only be used once.',
      );
    }

    try {
      await userModel.create({
        firstName: account.firstName,
        lastName: account.lastName,
        email: account.email,
        password: account.password,
        role: USER_ROLES.ADMIN,
      });
    } catch (error) {
      if (error?.code === 11000) {
        throw new AdminBootstrapError(
          'An account with the configured ADMIN_EMAIL already exists. No changes were made.',
        );
      }
      throw error;
    }
  } finally {
    await disconnect();
  }

  log('Initial administrator account created successfully.');
}

const scriptPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (scriptPath && fileURLToPath(import.meta.url) === scriptPath) {
  bootstrapAdmin().catch((error) => {
    console.error(getSafeBootstrapFailureMessage(error));
    process.exitCode = 1;
  });
}
