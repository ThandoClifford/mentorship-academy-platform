import assert from 'node:assert/strict';
import { test } from 'node:test';
import User, { USER_ROLES } from '../models/User.js';
import {
  login,
  register,
  registerAdmin,
} from '../controllers/authController.js';
import authRoutes from '../routes/authRoutes.js';
import ApiError from '../utils/ApiError.js';

const invitationCode = 'one-time-test-invitation-code-2026-012345';
const testPassword = 'Test-only admin password 47!';
const originalJwtSecret = process.env.JWT_SECRET;
process.env.JWT_SECRET = 'test-jwt-secret-for-auth-controller-32-chars';

function queryResult(value) {
  const query = Promise.resolve(value);
  query.session = async () => value;
  query.select = () => query;
  return query;
}

function createResponse() {
  return {
    statusCode: undefined,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
    },
  };
}

function getPasswordHashHook() {
  return User.schema.s.hooks._pres
    .get('save')
    .find(({ fn }) => fn.name === 'hashPassword')
    .fn;
}

async function createHashedUser(data) {
  const user = new User(data);
  await getPasswordHashHook().call(user);
  return user;
}

function createModels() {
  const state = { users: [], signupLock: false };
  const userModel = {
    exists(filter) {
      const found = filter.role
        ? state.users.some((user) => user.role === filter.role)
        : state.users.some((user) => user.email === filter.email);
      return queryResult(found ? { _id: 'existing' } : null);
    },
    async create(input) {
      if (Array.isArray(input)) {
        const [data] = input;
        const user = await createHashedUser(data);
        state.users.push(user);
        return [user];
      }
      const user = await createHashedUser(input);
      state.users.push(user);
      return user;
    },
    findOne(filter) {
      return queryResult(state.users.find((user) => user.email === filter.email) || null);
    },
  };
  const signupLockModel = {
    exists() {
      return queryResult(state.signupLock ? { _id: 'initial-admin' } : null);
    },
    async create(_input, { session } = {}) {
      assert.ok(session);
      if (state.signupLock) {
        const error = new Error('Duplicate signup lock.');
        error.code = 11000;
        error.keyPattern = { _id: 1 };
        throw error;
      }
      state.signupLock = true;
    },
  };
  const startSession = async () => ({
    async withTransaction(work) {
      await work();
    },
    async endSession() {},
  });

  return { state, userModel, signupLockModel, startSession };
}

test.after(() => {
  if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalJwtSecret;
});

test('auth routes retain admin signup and do not register the retired bootstrap endpoint', () => {
  const postPaths = authRoutes.stack
    .filter((layer) => layer.route && layer.route.methods.post)
    .map((layer) => layer.route.path);

  assert.ok(postPaths.includes('/admin-signup'));
  assert.equal(postPaths.includes('/bootstrap-admin'), false);
});

test('normal registration creates a mentee and ignores a submitted ADMIN role', async () => {
  const { userModel } = createModels();
  const response = createResponse();

  await register(
    {
      body: {
        firstName: 'Mentee',
        lastName: 'Test',
        email: 'MENTEE@example.test',
        password: testPassword,
        role: USER_ROLES.ADMIN,
      },
    },
    response,
    { userModel, databaseConnected: () => true },
  );

  assert.equal(response.statusCode, 201);
  assert.equal(response.body.user.role, USER_ROLES.MENTEE);
  assert.notEqual(response.body.user.password, testPassword);
});

test('valid invitation creates and automatically authenticates the initial admin', async () => {
  const { state, userModel, signupLockModel, startSession } = createModels();
  const response = createResponse();

  await registerAdmin(
    {
      body: {
        firstName: 'Initial',
        lastName: 'Administrator',
        email: 'ADMIN@example.test',
        password: testPassword,
        invitationCode,
        role: USER_ROLES.MENTEE,
      },
    },
    response,
    {
      userModel,
      signupLockModel,
      startSession,
      configuredInvitationCode: invitationCode,
      databaseConnected: () => true,
    },
  );

  assert.equal(response.statusCode, 201);
  assert.equal(response.body.user.role, USER_ROLES.ADMIN);
  assert.equal(response.body.user.email, 'admin@example.test');
  assert.equal(await state.users[0].comparePassword(testPassword), true);
  assert.notEqual(state.users[0].password, testPassword);
  assert.equal(state.signupLock, true);
  assert.equal(JSON.parse(Buffer.from(response.body.token.split('.')[1], 'base64url')).role, USER_ROLES.ADMIN);

  const loginResponse = createResponse();
  await login(
    {
      body: { email: 'admin@example.test', password: testPassword },
    },
    loginResponse,
    { userModel, databaseConnected: () => true },
  );
  assert.equal(loginResponse.statusCode, 200);
  assert.equal(loginResponse.body.user.role, USER_ROLES.ADMIN);
});

test('invalid invitation is rejected before creating a user or consuming the invitation', async () => {
  const { state, userModel, signupLockModel, startSession } = createModels();
  const response = createResponse();

  await assert.rejects(
    registerAdmin(
      {
        body: {
          firstName: 'Initial',
          lastName: 'Administrator',
          email: 'admin@example.test',
          password: testPassword,
          invitationCode: 'not-the-invitation',
        },
      },
      response,
      {
        userModel,
        signupLockModel,
        startSession,
        configuredInvitationCode: invitationCode,
        databaseConnected: () => true,
      },
    ),
    (error) => error instanceof ApiError && error.statusCode === 403,
  );

  assert.equal(state.users.length, 0);
  assert.equal(state.signupLock, false);
});

test('a successfully used invitation cannot register another administrator', async () => {
  const { state, userModel, signupLockModel, startSession } = createModels();
  state.signupLock = true;

  await assert.rejects(
    registerAdmin(
      {
        body: {
          firstName: 'Another',
          lastName: 'Administrator',
          email: 'another-admin@example.test',
          password: testPassword,
          invitationCode,
        },
      },
      createResponse(),
      {
        userModel,
        signupLockModel,
        startSession,
        configuredInvitationCode: invitationCode,
        databaseConnected: () => true,
      },
    ),
    (error) => (
      error instanceof ApiError &&
      error.statusCode === 409 &&
      /already been used/i.test(error.message)
    ),
  );

  assert.equal(state.users.length, 0);
});

test('administrator signup does not duplicate an existing account or consume the invitation', async () => {
  const { state, userModel, signupLockModel, startSession } = createModels();
  state.users.push(new User({
    firstName: 'Existing',
    lastName: 'Mentee',
    email: 'existing@example.test',
    password: testPassword,
    role: USER_ROLES.MENTEE,
  }));

  await assert.rejects(
    registerAdmin(
      {
        body: {
          firstName: 'Initial',
          lastName: 'Administrator',
          email: 'EXISTING@example.test',
          password: testPassword,
          invitationCode,
        },
      },
      createResponse(),
      {
        userModel,
        signupLockModel,
        startSession,
        configuredInvitationCode: invitationCode,
        databaseConnected: () => true,
      },
    ),
    (error) => (
      error instanceof ApiError &&
      error.statusCode === 409 &&
      /account with this email already exists/i.test(error.message)
    ),
  );

  assert.equal(state.users.length, 1);
  assert.equal(state.signupLock, false);
});

test('existing administrator is preserved and signup lock commits against concurrent attempts', async () => {
  const { state, userModel, signupLockModel, startSession } = createModels();
  const existingAdmin = new User({
    firstName: 'Existing',
    lastName: 'Administrator',
    email: 'existing-admin@example.test',
    password: testPassword,
    role: USER_ROLES.ADMIN,
  });
  state.users.push(existingAdmin);

  const dependencies = {
    userModel,
    signupLockModel,
    startSession,
    configuredInvitationCode: invitationCode,
    databaseConnected: () => true,
  };
  const attempt = (email) => registerAdmin(
    {
      body: {
        firstName: 'Another',
        lastName: 'Administrator',
        email,
        password: testPassword,
        invitationCode,
      },
    },
    createResponse(),
    dependencies,
  );
  const results = await Promise.allSettled([
    attempt('first@example.test'),
    attempt('second@example.test'),
  ]);
  const errors = results
    .filter((result) => result.status === 'rejected')
    .map((result) => result.reason);

  assert.equal(results.length, 2);
  assert.equal(errors.length, 2);
  assert.ok(errors.every((error) => error instanceof ApiError && error.statusCode === 409));
  assert.ok(errors.some((error) => /administrator already exists/i.test(error.message)));
  assert.ok(errors.some((error) => /invitation has already been used/i.test(error.message)));
  assert.equal(state.signupLock, true);
  assert.equal(state.users.length, 1);
  assert.equal(state.users[0], existingAdmin);
  assert.equal(existingAdmin.password, testPassword);
});
