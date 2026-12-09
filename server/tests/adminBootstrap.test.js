import assert from 'node:assert/strict';
import { test } from 'node:test';
import User, { USER_ROLES } from '../models/User.js';
import requireRole from '../middleware/requireRole.js';
import {
  AdminBootstrapError,
  bootstrapAdmin,
  getSafeBootstrapFailureMessage,
} from '../scripts/bootstrapAdmin.js';

const testPassword = 'Test-only bootstrap password 47!';
const testMongoUri = 'mongodb://test.invalid/mentorship_academy';

function createConfiguration(overrides = {}) {
  return {
    ADMIN_BOOTSTRAP_CONFIRM: 'CREATE_FIRST_ADMIN',
    ADMIN_FIRST_NAME: '  Initial ',
    ADMIN_LAST_NAME: ' Administrator  ',
    ADMIN_EMAIL: ' INITIAL.ADMIN@example.test ',
    ADMIN_PASSWORD: testPassword,
    MONGO_URI: testMongoUri,
    ...overrides,
  };
}

function getPasswordHashHook() {
  return User.schema.s.hooks._pres
    .get('save')
    .find(({ fn }) => fn.name === 'hashPassword')
    .fn;
}

test('creates an ADMIN with normalized identity and a hashed password accepted by auth', async () => {
  let createdUser;
  let createdData;
  let disconnectCount = 0;
  const output = [];
  const userModel = {
    async exists() {
      return null;
    },
    async create(data) {
      createdData = data;
      createdUser = new User(data);
      await getPasswordHashHook().call(createdUser);
      return createdUser;
    },
  };

  await bootstrapAdmin({
    env: createConfiguration(),
    userModel,
    connect: async () => {},
    disconnect: async () => {
      disconnectCount += 1;
    },
    log: (message) => output.push(message),
  });

  assert.equal(createdData.firstName, 'Initial');
  assert.equal(createdData.lastName, 'Administrator');
  assert.equal(createdData.email, 'initial.admin@example.test');
  assert.equal(createdData.role, USER_ROLES.ADMIN);
  assert.equal(createdUser.role, USER_ROLES.ADMIN);
  assert.notEqual(createdUser.password, testPassword);
  assert.equal(await createdUser.comparePassword(testPassword), true);

  const authorizationError = await new Promise((resolve) => {
    requireRole(USER_ROLES.ADMIN)({ user: createdUser }, {}, resolve);
  });
  assert.equal(authorizationError, undefined);
  assert.equal(disconnectCount, 1);
  assert.deepEqual(output, ['Initial administrator account created successfully.']);

  const loggedOutput = output.join('\n');
  for (const secret of [testPassword, createdUser.password, testMongoUri, createdUser.email]) {
    assert.equal(loggedOutput.includes(secret), false);
  }
});

test('refuses an existing email without creating or changing an account', async () => {
  let createCount = 0;
  let disconnectCount = 0;
  const output = [];
  const userModel = {
    async exists(filter) {
      return filter.email ? { _id: 'existing-user' } : null;
    },
    async create() {
      createCount += 1;
    },
  };

  await assert.rejects(
    bootstrapAdmin({
      env: createConfiguration(),
      userModel,
      connect: async () => {},
      disconnect: async () => {
        disconnectCount += 1;
      },
      log: (message) => output.push(message),
    }),
    (error) => error instanceof AdminBootstrapError,
  );

  assert.equal(createCount, 0);
  assert.equal(disconnectCount, 1);
  assert.deepEqual(output, []);
});

test('refuses a second administrator and requires explicit confirmation before connecting', async () => {
  let connectCount = 0;
  let createCount = 0;
  let disconnectCount = 0;
  const userModel = {
    async exists(filter) {
      return filter.role === USER_ROLES.ADMIN ? { _id: 'existing-admin' } : null;
    },
    async create() {
      createCount += 1;
    },
  };

  await assert.rejects(
    bootstrapAdmin({
      env: createConfiguration(),
      userModel,
      connect: async () => {
        connectCount += 1;
      },
      disconnect: async () => {
        disconnectCount += 1;
      },
      log: () => {},
    }),
    /administrator already exists/i,
  );
  assert.equal(createCount, 0);
  assert.equal(disconnectCount, 1);

  await assert.rejects(
    bootstrapAdmin({
      env: createConfiguration({ ADMIN_BOOTSTRAP_CONFIRM: '' }),
      connect: async () => {
        connectCount += 1;
      },
      disconnect: async () => {},
    }),
    /explicitly confirm/i,
  );
  assert.equal(connectCount, 1);
});

test('sanitizes unexpected failures instead of logging credential or URI details', () => {
  const error = new Error(
    `Connection failed for ${testMongoUri}; password=${testPassword}; hash=private-hash`,
  );
  const message = getSafeBootstrapFailureMessage(error);

  assert.equal(message.includes(testMongoUri), false);
  assert.equal(message.includes(testPassword), false);
  assert.equal(message.includes('private-hash'), false);
});
