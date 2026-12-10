import assert from 'node:assert/strict';
import { test } from 'node:test';
import User, { USER_ROLES } from '../models/User.js';
import {
  login,
  register,
  registerAdmin,
  registerAdditionalAdmin,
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
  const state = { users: [], signupLocks: new Set() };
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
    exists(filter) {
      return queryResult(
        state.signupLocks.has(filter._id) ? { _id: filter._id } : null,
      );
    },
    async create([lock], { session } = {}) {
      assert.ok(session);
      if (state.signupLocks.has(lock._id)) {
        const error = new Error('Duplicate signup lock.');
        error.code = 11000;
        error.keyPattern = { _id: 1 };
        throw error;
      }
      state.signupLocks.add(lock._id);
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
  assert.ok(postPaths.includes('/admin-signup/additional'));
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
  assert.ok(state.signupLocks.has('initial-admin'));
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
  assert.equal(state.signupLocks.size, 0);
});

test('a successfully used invitation cannot register another administrator', async () => {
  const { state, userModel, signupLockModel, startSession } = createModels();
  state.signupLocks.add('initial-admin');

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
  assert.equal(state.signupLocks.size, 0);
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
  assert.ok(state.signupLocks.has('initial-admin'));
  assert.equal(state.users.length, 1);
  assert.equal(state.users[0], existingAdmin);
  assert.equal(existingAdmin.password, testPassword);
});

function createExistingAdmin(state) {
  const user = new User({
    firstName: 'Existing',
    lastName: 'Administrator',
    email: 'existing-admin@example.test',
    password: testPassword,
    role: USER_ROLES.ADMIN,
  });
  state.users.push(user);
  return user;
}

function createAdditionalAdminRequest(email, code = invitationCode) {
  return {
    body: {
      firstName: 'Additional',
      lastName: 'Administrator',
      email,
      password: testPassword,
      invitationCode: code,
    },
  };
}

function getAdditionalSignupDependencies(models) {
  return {
    ...models,
    configuredInvitationCode: invitationCode,
    databaseConnected: () => true,
  };
}

test('additional administrator signup accepts a valid one-time invitation', async () => {
  const models = createModels();
  const existingAdmin = createExistingAdmin(models.state);
  const response = createResponse();

  await registerAdditionalAdmin(
    createAdditionalAdminRequest('additional@example.test'),
    response,
    getAdditionalSignupDependencies(models),
  );

  assert.equal(response.statusCode, 201);
  assert.equal(response.body.user.role, USER_ROLES.ADMIN);
  assert.equal(response.body.user.email, 'additional@example.test');
  assert.equal(models.state.users.length, 2);
  assert.equal(models.state.users[0], existingAdmin);
  assert.notEqual(models.state.users[1].password, testPassword);
  assert.equal(await models.state.users[1].comparePassword(testPassword), true);
  assert.equal(models.state.signupLocks.size, 1);
});

test('additional administrator signup rejects an invalid invitation', async () => {
  const models = createModels();
  createExistingAdmin(models.state);

  await assert.rejects(
    registerAdditionalAdmin(
      createAdditionalAdminRequest('additional@example.test', 'invalid invitation'),
      createResponse(),
      getAdditionalSignupDependencies(models),
    ),
    (error) => error instanceof ApiError && error.statusCode === 403,
  );

  assert.equal(models.state.users.length, 1);
  assert.equal(models.state.signupLocks.size, 0);
});

test('additional administrator invitation cannot create the first administrator', async () => {
  const models = createModels();

  await assert.rejects(
    registerAdditionalAdmin(
      createAdditionalAdminRequest('additional@example.test'),
      createResponse(),
      getAdditionalSignupDependencies(models),
    ),
    (error) => (
      error instanceof ApiError &&
      error.statusCode === 409 &&
      /initial administrator must exist/i.test(error.message)
    ),
  );

  assert.equal(models.state.users.length, 0);
  assert.equal(models.state.signupLocks.size, 0);
});

test('an additional administrator invitation cannot be reused', async () => {
  const models = createModels();
  createExistingAdmin(models.state);
  const dependencies = getAdditionalSignupDependencies(models);

  await registerAdditionalAdmin(
    createAdditionalAdminRequest('additional@example.test'),
    createResponse(),
    dependencies,
  );

  await assert.rejects(
    registerAdditionalAdmin(
      createAdditionalAdminRequest('second-additional@example.test'),
      createResponse(),
      dependencies,
    ),
    (error) => (
      error instanceof ApiError &&
      error.statusCode === 409 &&
      /already been used/i.test(error.message)
    ),
  );

  assert.equal(models.state.users.length, 2);
  assert.equal(models.state.signupLocks.size, 1);
});

test('additional administrator signup rejects duplicate emails without consuming the invitation', async () => {
  const models = createModels();
  createExistingAdmin(models.state);
  models.state.users.push(new User({
    firstName: 'Existing',
    lastName: 'Mentee',
    email: 'existing@example.test',
    password: testPassword,
    role: USER_ROLES.MENTEE,
  }));

  await assert.rejects(
    registerAdditionalAdmin(
      createAdditionalAdminRequest('EXISTING@example.test'),
      createResponse(),
      getAdditionalSignupDependencies(models),
    ),
    (error) => (
      error instanceof ApiError &&
      error.statusCode === 409 &&
      /account with this email already exists/i.test(error.message)
    ),
  );

  assert.equal(models.state.users.length, 2);
  assert.equal(models.state.signupLocks.size, 0);
});

test('concurrent additional administrator requests consume a shared invitation only once', async () => {
  const models = createModels();
  const existingAdmin = createExistingAdmin(models.state);
  const dependencies = getAdditionalSignupDependencies(models);
  const results = await Promise.allSettled([
    registerAdditionalAdmin(
      createAdditionalAdminRequest('first-additional@example.test'),
      createResponse(),
      dependencies,
    ),
    registerAdditionalAdmin(
      createAdditionalAdminRequest('second-additional@example.test'),
      createResponse(),
      dependencies,
    ),
  ]);
  const fulfilled = results.filter((result) => result.status === 'fulfilled');
  const rejected = results.filter((result) => result.status === 'rejected');

  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.statusCode, 409);
  assert.equal(models.state.users.length, 2);
  assert.equal(models.state.users[0], existingAdmin);
  assert.equal(models.state.users[1].role, USER_ROLES.ADMIN);
  assert.equal(models.state.signupLocks.size, 1);
});
