import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { afterEach, test } from 'node:test';
import { connectDatabase } from '../config/database.js';

const originalMongoUri = process.env.MONGO_URI;
const originalConnect = mongoose.connect;

afterEach(() => {
  if (originalMongoUri === undefined) delete process.env.MONGO_URI;
  else process.env.MONGO_URI = originalMongoUri;
  mongoose.connect = originalConnect;
});

test('connectDatabase selects mentorship_academy for the configured MongoDB URI', async () => {
  const uri = 'mongodb+srv://cluster.example.mongodb.net/?retryWrites=true';
  let connectionArguments;
  process.env.MONGO_URI = uri;
  mongoose.connect = async (...args) => {
    connectionArguments = args;
    return mongoose;
  };

  await connectDatabase();

  assert.deepEqual(connectionArguments, [
    uri,
    { dbName: 'mentorship_academy' },
  ]);
});
