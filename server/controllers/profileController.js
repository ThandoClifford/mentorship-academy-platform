import {
  getMenteeCompletion,
  getMenteeProfile,
  getMentorCompletion,
  getMentorProfile,
  saveMenteeProfile,
  saveMenteeProfilePhoto,
  saveMentorProfile,
  saveMentorProfilePhoto,
} from '../services/profileService.js';
import ApiError from '../utils/ApiError.js';
import {
  deleteStoredProfilePhoto,
  storeProfilePhoto,
} from '../utils/profilePhotoStorage.js';

function getUserId(request) {
  return request.user._id;
}

async function uploadProfilePhoto(request, response, getProfile, saveProfile) {
  if (!request.file) {
    throw new ApiError(400, 'Choose a profile picture to upload.');
  }

  const userId = getUserId(request);
  const previousProfile = await getProfile(userId);
  const storedPath = await storeProfilePhoto(request.file);

  try {
    await saveProfile(userId, storedPath);
  } catch (error) {
    try {
      await deleteStoredProfilePhoto(storedPath);
    } catch (cleanupError) {
      console.error('Could not clean up an unsuccessful profile picture upload.', cleanupError);
    }
    throw error;
  }

  if (previousProfile?.profilePhoto && previousProfile.profilePhoto !== storedPath) {
    try {
      await deleteStoredProfilePhoto(previousProfile.profilePhoto);
    } catch (error) {
      console.error('Could not remove a replaced profile picture.', error);
    }
  }

  response.status(200).json({ profilePhoto: storedPath });
}

export async function readMenteeProfile(request, response) {
  const profile = await getMenteeProfile(getUserId(request));
  if (!profile) {
    throw new ApiError(404, 'Mentee profile has not been created yet.');
  }
  response.status(200).json({ profile });
}

export async function writeMenteeProfile(request, response) {
  const profile = await saveMenteeProfile(getUserId(request), request.body);
  response.status(200).json({ profile });
}

export async function uploadMenteeProfilePhoto(request, response) {
  await uploadProfilePhoto(
    request,
    response,
    getMenteeProfile,
    saveMenteeProfilePhoto,
  );
}

export async function readMenteeProfileCompletion(request, response) {
  const completion = await getMenteeCompletion(getUserId(request));
  response.status(200).json(completion);
}

export async function readMentorProfile(request, response) {
  const profile = await getMentorProfile(getUserId(request));
  if (!profile) {
    throw new ApiError(404, 'Mentor profile has not been created yet.');
  }
  response.status(200).json({ profile });
}

export async function writeMentorProfile(request, response) {
  const profile = await saveMentorProfile(getUserId(request), request.body);
  response.status(200).json({ profile });
}

export async function uploadMentorProfilePhoto(request, response) {
  await uploadProfilePhoto(
    request,
    response,
    getMentorProfile,
    saveMentorProfilePhoto,
  );
}

export async function readMentorProfileCompletion(request, response) {
  const completion = await getMentorCompletion(getUserId(request));
  response.status(200).json(completion);
}
