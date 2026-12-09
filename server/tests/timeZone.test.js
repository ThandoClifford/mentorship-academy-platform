import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { test } from 'node:test';
import MentorApplication from '../models/MentorApplication.js';
import MentorProfile from '../models/MentorProfile.js';
import { saveMentorProfile } from '../services/profileService.js';
import { normalizeIanaTimeZone } from '../utils/timeZone.js';

test('normalizes valid IANA time zones and rejects invalid values', () => {
  assert.equal(
    normalizeIanaTimeZone(' Africa/Johannesburg '),
    'Africa/Johannesburg',
  );
  assert.equal(normalizeIanaTimeZone('erah'), null);
});

test('mentor profile and application schemas reject invalid time zones', async () => {
  for (const Model of [MentorProfile, MentorApplication]) {
    const user = new mongoose.Types.ObjectId();
    const normalizedTimeZone = normalizeIanaTimeZone('US/Eastern');
    const normalized = new Model({
      user,
      availability: { timeZone: 'US/Eastern' },
    });
    assert.equal(normalized.availability.timeZone, normalizedTimeZone);

    const valid = new Model({
      user,
      availability: { timeZone: 'Africa/Johannesburg' },
    });
    await assert.doesNotReject(valid.validate());

    const invalid = new Model({
      user,
      availability: { timeZone: 'erah' },
    });
    await assert.rejects(
      invalid.validate(),
      (error) => Boolean(error.errors['availability.timeZone']),
    );
  }
});

test('mentor profile updates reject invalid time zones before persistence', async () => {
  await assert.rejects(
    saveMentorProfile(new mongoose.Types.ObjectId(), {
      availability: { timeZone: 'erah' },
    }),
    (error) =>
      error.statusCode === 400 &&
      error.errors['availability.timeZone'] ===
        'Provide a valid IANA time zone identifier.',
  );
});
