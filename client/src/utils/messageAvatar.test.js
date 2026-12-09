import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getMessageAvatarUser } from './messageAvatar.js';

const relationship = {
  mentee: {
    id: 'mentee-1',
    firstName: 'Mina',
    lastName: 'Mentee',
    profilePhoto: '/uploads/profile-photos/mentee.png',
  },
  mentor: {
    id: 'mentor-1',
    firstName: 'Morris',
    lastName: 'Mentor',
    profilePhoto: '/uploads/profile-photos/mentor.png',
  },
};

test('incoming message uses the sender participant profile photo', () => {
  const avatarUser = getMessageAvatarUser(
    { sender: { id: 'mentor-1', firstName: 'Morris', lastName: 'Mentor' } },
    relationship,
    { id: 'mentee-1', profilePhoto: relationship.mentee.profilePhoto },
    'mentee-1',
  );

  assert.equal(avatarUser.profilePhoto, relationship.mentor.profilePhoto);
  assert.equal(avatarUser.firstName, 'Morris');
});

test('outgoing message uses the current user profile photo', () => {
  const avatarUser = getMessageAvatarUser(
    { sender: { id: 'mentee-1', firstName: 'Mina', lastName: 'Mentee' } },
    relationship,
    { id: 'mentee-1', profilePhoto: '/uploads/profile-photos/current.png' },
    'mentee-1',
  );

  assert.equal(avatarUser.profilePhoto, '/uploads/profile-photos/current.png');
  assert.equal(avatarUser.firstName, 'Mina');
});

test('messages without a photo preserve the sender name for initials fallback', () => {
  const avatarUser = getMessageAvatarUser(
    { sender: { id: 'mentor-1', firstName: 'Morris', lastName: 'Mentor' } },
    {
      ...relationship,
      mentor: { ...relationship.mentor, profilePhoto: '' },
    },
    { id: 'mentee-1' },
    'mentee-1',
  );

  assert.equal(avatarUser.profilePhoto, '');
  assert.equal(avatarUser.firstName, 'Morris');
});
