import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import ProfileAvatar from '../../components/ProfileAvatar.jsx';
import * as profileService from '../../services/profileService.js';
import { IANA_TIME_ZONES, normalizeIanaTimeZone } from '../../utils/timeZones.js';

const profilePhotoMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const maxProfilePhotoSize = 5 * 1024 * 1024;

const days = [
  ['MONDAY', 'Monday'],
  ['TUESDAY', 'Tuesday'],
  ['WEDNESDAY', 'Wednesday'],
  ['THURSDAY', 'Thursday'],
  ['FRIDAY', 'Friday'],
  ['SATURDAY', 'Saturday'],
  ['SUNDAY', 'Sunday'],
];

const mentorshipStyles = [
  ['STRUCTURED', 'Structured'],
  ['FLEXIBLE', 'Flexible'],
  ['GOAL_ORIENTED', 'Goal oriented'],
  ['CONVERSATIONAL', 'Conversational'],
  ['MIXED', 'A mix of styles'],
];

const careerStages = [
  ['STUDENT', 'Student'],
  ['EARLY_CAREER', 'Early career'],
  ['MID_CAREER', 'Mid-career'],
  ['SENIOR', 'Senior'],
  ['CAREER_CHANGE', 'Career change'],
];

const menteeConfig = {
  heading: 'Build your mentorship profile',
  intro: "Tell us about your background, goals and interests. We'll use this information to help you find better mentor matches.",
  getter: profileService.getMenteeProfile,
  updater: profileService.updateMenteeProfile,
  completionGetter: profileService.getMenteeProfileCompletion,
  sectionDescriptions: {
    'About You': 'Give mentors a brief introduction and a little context about you.',
    'Education & Career': 'Share your education and the career areas you are exploring.',
    'Your Goals': 'Tell us what you want to learn, achieve and build on.',
    'Mentor Preferences': 'Choose the experience and approach that would best support you.',
  },
  fields: [
    { name: 'bio', label: 'Introduction', type: 'textarea', section: 'About You', rows: 4 },
    { name: 'phone', label: 'Phone', section: 'About You' },
    { name: 'location', label: 'Location', section: 'About You' },
    { name: 'institution', label: 'Institution', section: 'Education & Career' },
    { name: 'qualification', label: 'Qualification', section: 'Education & Career' },
    { name: 'fieldOfStudy', label: 'Field of study', section: 'Education & Career' },
    { name: 'careerStage', label: 'Career stage', type: 'select', options: careerStages, section: 'Education & Career' },
    { name: 'industries', label: 'Industries', type: 'array', section: 'Education & Career' },
    { name: 'experienceAreas', label: 'Experience areas', type: 'array', section: 'Education & Career' },
    { name: 'careerGoals', label: 'Career goals', type: 'array', section: 'Your Goals' },
    { name: 'mentorshipGoals', label: 'Mentorship goals', type: 'array', section: 'Your Goals' },
    { name: 'interests', label: 'Interests', type: 'array', section: 'Your Goals' },
    { name: 'skills', label: 'Skills', type: 'array', section: 'Your Goals' },
    { name: 'preferredMentorExpertise', label: 'Preferred mentor expertise', type: 'array', section: 'Mentor Preferences' },
    { name: 'preferredIndustry', label: 'Preferred industries', type: 'array', section: 'Mentor Preferences' },
    { name: 'preferredMentorshipStyle', label: 'Preferred mentorship style', type: 'array-select', options: mentorshipStyles, section: 'Mentor Preferences' },
  ],
};

const mentorConfig = {
  heading: 'Mentor Profile',
  intro: 'Share your professional background and the areas where you can support others.',
  getter: profileService.getMentorProfile,
  updater: profileService.updateMentorProfile,
  completionGetter: profileService.getMentorProfileCompletion,
  fields: [
    { name: 'bio', label: 'About me', type: 'textarea', section: 'About you', rows: 4 },
    { name: 'phone', label: 'Phone', section: 'About you' },
    { name: 'location', label: 'Location', section: 'About you' },
    { name: 'jobTitle', label: 'Job title', section: 'Professional background' },
    { name: 'company', label: 'Company', section: 'Professional background' },
    { name: 'industry', label: 'Industry', section: 'Professional background' },
    { name: 'yearsOfExperience', label: 'Years of experience', type: 'number', section: 'Professional background' },
    { name: 'professionalBackground', label: 'Professional background', type: 'textarea', section: 'Professional background', rows: 4 },
    { name: 'expertise', label: 'Expertise', type: 'array', section: 'Expertise and mentorship' },
    { name: 'skills', label: 'Skills', type: 'array', section: 'Expertise and mentorship' },
    { name: 'specialisations', label: 'Specialisations', type: 'array', section: 'Expertise and mentorship' },
    { name: 'experienceAreas', label: 'Experience areas', type: 'array', section: 'Expertise and mentorship' },
    { name: 'mentorshipAreas', label: 'Mentorship areas', type: 'array', section: 'Expertise and mentorship' },
    { name: 'mentorshipStyle', label: 'Mentorship style', type: 'select', options: mentorshipStyles, section: 'Expertise and mentorship' },
    { name: 'languages', label: 'Languages', type: 'array', section: 'Expertise and mentorship' },
  ],
};

const emptyAvailability = {
  days: [],
  timeZone: '',
  timeSlots: [],
};

function createEmptyTimeSlot() {
  return { start: '', end: '' };
}

function normalizeAvailability(availability) {
  const source = availability || {};
  const timeSlots = Array.isArray(source.timeSlots)
    ? source.timeSlots
      .filter((slot) => slot && (slot.start || slot.end))
      .map((slot) => ({
        start: typeof slot.start === 'string' ? slot.start : '',
        end: typeof slot.end === 'string' ? slot.end : '',
      }))
    : [];

  return {
    days: Array.isArray(source.days) ? source.days : [],
    timeZone: typeof source.timeZone === 'string' ? source.timeZone : '',
    timeSlots: timeSlots.length ? timeSlots : [createEmptyTimeSlot()],
  };
}

function createEmptyProfile(config) {
  return config.fields.reduce(
    (profile, field) => {
      profile[field.name] =
        field.type === 'array' || field.type === 'array-select'
          ? []
          : field.type === 'number'
            ? null
            : '';
      return profile;
    },
    { availability: { days: [], timeZone: '', timeSlots: [createEmptyTimeSlot()] } },
  );
}

function profilePayload(profile, fields) {
  const editableProfile = fields.reduce((payload, field) => {
    payload[field.name] = profile[field.name];
    return payload;
  }, {});

  const timeSlots = (profile.availability?.timeSlots || [])
    .map((slot) => ({
      start: typeof slot?.start === 'string' ? slot.start.trim() : '',
      end: typeof slot?.end === 'string' ? slot.end.trim() : '',
    }))
    .filter((slot) => slot.start || slot.end);

  return {
    ...editableProfile,
    availability: {
      days: Array.isArray(profile.availability?.days) ? profile.availability.days : [],
      timeZone: typeof profile.availability?.timeZone === 'string'
        ? profile.availability.timeZone.trim()
        : '',
      timeSlots,
    },
  };
}

function getFieldError(errors, field) {
  if (!errors) return '';
  return errors[field] || errors[`availability.${field}`] || '';
}

const completionFieldLabels = {
  bio: 'About me',
  location: 'Location',
  institution: 'Institution',
  qualification: 'Qualification',
  fieldOfStudy: 'Field of study',
  careerStage: 'Career stage',
  careerGoals: 'Career goals',
  mentorshipGoals: 'Mentorship goals',
  interests: 'Interests',
  preferredMentorExpertise: 'Preferred mentor expertise',
  preferredIndustry: 'Preferred industries',
  preferredMentorshipStyle: 'Preferred mentorship style',
  skills: 'Skills',
  industries: 'Industries',
  experienceAreas: 'Experience areas',
  availability: 'Availability',
};

function getCompletionFieldLabel(field) {
  if (completionFieldLabels[field]) return completionFieldLabels[field];
  return field
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/^./, (character) => character.toUpperCase());
}

function ArrayField({ field, id, value, onChange, error }) {
  const [draft, setDraft] = useState('');

  function addValue(event) {
    event.preventDefault();
    const item = draft.trim();
    if (!item || value.includes(item)) return;
    onChange([...value, item]);
    setDraft('');
  }

  return (
    <div className="profile-array-field">
      <div className="profile-chip-list" aria-label={`${field.label} selected values`}>
        {value.map((item, index) => (
          <span className="profile-chip" key={`${item}-${index}`}>
            {item}
            <button
              aria-label={`Remove ${item}`}
              onClick={() => onChange(value.filter((_, itemIndex) => itemIndex !== index))}
              type="button"
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="profile-array-entry">
        <input
          id={id}
          aria-label={`Add ${field.label}`}
          value={draft}
          maxLength={field.maxLength || 100}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') addValue(event);
          }}
        />
        <button className="profile-secondary-button" onClick={addValue} type="button">
          Add
        </button>
      </div>
      {error && <span className="profile-field-error">{error}</span>}
    </div>
  );
}

function ProfileField({ field, value, onChange, error }) {
  const id = `profile-${field.name}`;
  const describedBy = error ? `${id}-error` : undefined;

  if (field.type === 'array') {
    return (
      <ArrayField
        field={field}
        id={id}
        value={value}
        onChange={onChange}
        error={error}
      />
    );
  }

  if (field.type === 'array-select') {
    return (
      <div className="profile-checkbox-list">
        {field.options.map(([optionValue, label]) => (
          <label className="profile-checkbox" key={optionValue}>
            <input
              checked={value.includes(optionValue)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...value, optionValue]
                    : value.filter((item) => item !== optionValue),
                )
              }
              type="checkbox"
            />
            <span>{label}</span>
          </label>
        ))}
        {error && <span className="profile-field-error">{error}</span>}
      </div>
    );
  }

  if (field.type === 'select') {
    return (
      <>
        <select
          id={id}
          value={value}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">Select an option</option>
          {field.options.map(([optionValue, label]) => (
            <option key={optionValue} value={optionValue}>
              {label}
            </option>
          ))}
        </select>
        {error && (
          <span className="profile-field-error" id={describedBy}>
            {error}
          </span>
        )}
      </>
    );
  }

  const commonProps = {
    id,
    value: field.type === 'number' && value === null ? '' : value,
    'aria-describedby': describedBy,
    onChange: (event) => {
      const nextValue =
        field.type === 'number'
          ? event.target.value === ''
            ? null
            : Number(event.target.value)
          : event.target.value;
      onChange(nextValue);
    },
  };

  return (
    <>
      {field.type === 'textarea' ? (
        <textarea {...commonProps} rows={field.rows || 3} maxLength={field.maxLength || 3000} />
      ) : (
        <input
          {...commonProps}
          type={field.type || 'text'}
          maxLength={field.maxLength || (field.type === 'number' ? undefined : 200)}
          min={field.type === 'number' ? 0 : undefined}
          max={field.type === 'number' ? 80 : undefined}
          step={field.type === 'number' ? 0.5 : undefined}
        />
      )}
      {error && (
        <span className="profile-field-error" id={describedBy}>
          {error}
        </span>
      )}
    </>
  );
}

export default function ProfileEditor({ role }) {
  const config = role === 'MENTEE' ? menteeConfig : mentorConfig;
  const { user, updateProfilePhoto } = useAuth();
  const navigate = useNavigate();
  const profilePhotoInputRef = useRef(null);
  const [profile, setProfile] = useState(() => createEmptyProfile(config));
  const [completion, setCompletion] = useState(null);
  const [mentorStatus, setMentorStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pageError, setPageError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [success, setSuccess] = useState('');
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoUploadProgress, setPhotoUploadProgress] = useState(0);
  const [photoError, setPhotoError] = useState('');
  const [photoSuccess, setPhotoSuccess] = useState('');

  useEffect(() => {
    if (!selectedPhoto) {
      setPhotoPreview('');
      return undefined;
    }

    const previewUrl = URL.createObjectURL(selectedPhoto);
    setPhotoPreview(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [selectedPhoto]);

  useEffect(() => {
    let active = true;

    Promise.all([
      config.getter().catch((error) => {
        if (error.response?.status === 404) return null;
        throw error;
      }),
      config.completionGetter(),
    ])
      .then(([savedProfile, profileCompletion]) => {
        if (!active) return;
        const blankProfile = createEmptyProfile(config);
        const loadedProfile = savedProfile || {};
        setProfile({
          ...blankProfile,
          ...loadedProfile,
          availability: normalizeAvailability(loadedProfile.availability),
        });
        setMentorStatus(loadedProfile.status || '');
        setCompletion(profileCompletion);
      })
      .catch((error) => {
        if (active) {
          setPageError(
            error.response?.data?.message ||
              'We could not load your profile. Please try again.',
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [config]);

  function updateField(name, value) {
    setProfile((current) => ({ ...current, [name]: value }));
    setFieldErrors((current) => ({ ...current, [name]: '' }));
    setSuccess('');
  }

  function handlePhotoSelection(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setPhotoError('');
    setPhotoSuccess('');
    if (!profilePhotoMimeTypes.has(file.type)) {
      setSelectedPhoto(null);
      setPhotoError('Choose a JPG, PNG, or WebP image.');
      return;
    }
    if (file.size > maxProfilePhotoSize) {
      setSelectedPhoto(null);
      setPhotoError('Profile pictures must be 5 MB or smaller.');
      return;
    }
    setSelectedPhoto(file);
  }

  async function handlePhotoUpload() {
    if (!selectedPhoto || photoUploading || saving) return;

    setPhotoUploading(true);
    setPhotoUploadProgress(0);
    setPhotoError('');
    setPhotoSuccess('');
    const onUploadProgress = (event) => {
      if (event.total) {
        setPhotoUploadProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    try {
      const storedPhoto = role === 'MENTEE'
        ? await profileService.uploadMenteeProfilePhoto(selectedPhoto, onUploadProgress)
        : await profileService.uploadMentorProfilePhoto(selectedPhoto, onUploadProgress);
      setProfile((current) => ({ ...current, profilePhoto: storedPhoto }));
      updateProfilePhoto(storedPhoto);
      setSelectedPhoto(null);
      setPhotoUploadProgress(100);
      setPhotoSuccess('Your profile picture has been uploaded.');
    } catch (error) {
      setPhotoError(
        error.response?.data?.message ||
          'We could not upload your profile picture. Please try again.',
      );
    } finally {
      setPhotoUploading(false);
    }
  }

  function updateAvailability(name, value) {
    setProfile((current) => ({
      ...current,
      availability: { ...current.availability, [name]: value },
    }));
    setFieldErrors((current) => ({ ...current, [`availability.${name}`]: '' }));
    setSuccess('');
  }

  function toggleAvailabilityDay(day, enabled) {
    setProfile((current) => {
      const currentDays = Array.isArray(current.availability?.days)
        ? current.availability.days
        : [];
      const nextDays = enabled
        ? (currentDays.includes(day) ? currentDays : [...currentDays, day])
        : currentDays.filter((item) => item !== day);
      return {
        ...current,
        availability: { ...current.availability, days: nextDays },
      };
    });
    setFieldErrors((current) => ({ ...current, 'availability.days': '' }));
    setSuccess('');
  }

  function updateAvailabilitySlot(index, field, value) {
    setProfile((current) => {
      const currentSlots = Array.isArray(current.availability?.timeSlots) && current.availability.timeSlots.length
        ? current.availability.timeSlots
        : [createEmptyTimeSlot()];
      const nextSlots = currentSlots.map((slot, slotIndex) =>
        slotIndex === index ? { ...slot, [field]: value } : slot,
      );
      return {
        ...current,
        availability: { ...current.availability, timeSlots: nextSlots },
      };
    });
    setFieldErrors((current) => ({ ...current, 'availability.timeSlots': '' }));
    setSuccess('');
  }

  function addAvailabilitySlot() {
    setProfile((current) => {
      const currentSlots = Array.isArray(current.availability?.timeSlots)
        ? current.availability.timeSlots
        : [];
      if (currentSlots.length >= 8) return current;
      return {
        ...current,
        availability: {
          ...current.availability,
          timeSlots: [...currentSlots, createEmptyTimeSlot()],
        },
      };
    });
    setSuccess('');
  }

  function removeAvailabilitySlot(index) {
    setProfile((current) => {
      const currentSlots = Array.isArray(current.availability?.timeSlots)
        ? current.availability.timeSlots
        : [];
      const nextSlots = currentSlots.filter((_, slotIndex) => slotIndex !== index);
      return {
        ...current,
        availability: {
          ...current.availability,
          timeSlots: nextSlots.length ? nextSlots : [createEmptyTimeSlot()],
        },
      };
    });
    setFieldErrors((current) => ({ ...current, 'availability.timeSlots': '' }));
    setSuccess('');
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const wasComplete = Boolean(completion?.isComplete);
    setPageError('');
    setFieldErrors({});
    setSuccess('');

    const mentorTimeZone = role === 'MENTOR'
      ? normalizeIanaTimeZone(profile.availability?.timeZone ?? '')
      : null;
    if (role === 'MENTOR' && mentorTimeZone === null) {
      const message = 'Enter a valid IANA time zone, such as Africa/Johannesburg.';
      setFieldErrors({ 'availability.timeZone': message });
      setPageError(message);
      return;
    }

    setSaving(true);
    try {
      const payload = profilePayload(profile, config.fields);
      if (role === 'MENTOR') payload.availability.timeZone = mentorTimeZone;
      const savedProfile = await config.updater(payload);
      const profileCompletion = await config.completionGetter();
      setProfile((current) => ({
        ...current,
        ...savedProfile,
        availability: normalizeAvailability(savedProfile.availability),
      }));
      setMentorStatus(savedProfile.status || mentorStatus);
      setCompletion(profileCompletion);
      setSuccess('Your profile has been saved.');
      if (role === 'MENTEE' && !wasComplete && profileCompletion?.isComplete) {
        navigate('/mentee/match', { replace: true });
      }
    } catch (error) {
      setFieldErrors(error.response?.data?.errors || {});
      setPageError(
        error.response?.data?.message ||
          'We could not save your profile. Please try again.',
      );
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <section className={`profile-page${role === 'MENTEE' ? ' profile-page-mentee' : ''}`} role="status">
        <p className="profile-loading">Loading your profile…</p>
      </section>
    );
  }

  const sections = [...new Set(config.fields.map((field) => field.section))];

  return (
    <section className={`profile-page${role === 'MENTEE' ? ' profile-page-mentee' : ''}`}>
      <header className="profile-page-header">
        <div>
          <span className="eyebrow">{role === 'MENTEE' ? 'Your mentorship journey' : 'The Mentorship Academy'}</span>
          <h1>{config.heading}</h1>
          <p>{config.intro}</p>
          {user && (
            <span className="profile-account-name">
              {user.firstName} {user.lastName}
            </span>
          )}
        </div>
        <div className="profile-completion" aria-live="polite">
          <div className="profile-completion-heading">
            <span>Profile completion</span>
            <strong>{completion?.percentage ?? 0}%</strong>
          </div>
          <div
            className="profile-progress-track"
            role="progressbar"
            aria-label="Profile completion"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={completion?.percentage ?? 0}
          >
            <span style={{ width: `${completion?.percentage ?? 0}%` }} />
          </div>
          {role === 'MENTEE' ? (
            <>
              <p>
                {completion?.isComplete
                  ? 'Your profile is ready to help us recommend mentors who fit your goals.'
                  : 'Complete your profile to help us understand your goals and recommend mentors who are a better fit.'}
              </p>
              {completion?.missingFields?.length > 0 && (
                <ul className="profile-missing-list">
                  {[...new Set(completion.missingFields.map(getCompletionFieldLabel))].map((label) => (
                    <li key={label}>{label}</li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <small>
              {completion?.completedFields ?? 0} of {completion?.totalFields ?? 0}{' '}
              recommended fields
            </small>
          )}
        </div>
      </header>

      {mentorStatus && (
        <div className="profile-status">
          Mentor profile status: <strong>{mentorStatus}</strong>
        </div>
      )}
      {pageError && (
        <p className="profile-message profile-error" role="alert">
          {pageError}
        </p>
      )}
      {success && (
        <p className="profile-message profile-success" role="status">
          {success}
        </p>
      )}

      <form className="profile-form" onSubmit={handleSubmit}>
        <fieldset className="profile-section profile-photo-section">
          <legend>Profile picture</legend>
          <p className="profile-subsection-description">
            Choose a JPG, PNG, or WebP image up to 5 MB.
          </p>
          <div className="profile-photo-editor">
            <ProfileAvatar
              className="profile-photo-preview"
              user={{ ...profile, firstName: user?.firstName, lastName: user?.lastName }}
              previewSrc={photoPreview}
              alt="Profile picture preview"
              loading="eager"
            />
            <div className="profile-photo-controls">
              <input
                ref={profilePhotoInputRef}
                className="visually-hidden"
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                onChange={handlePhotoSelection}
                tabIndex={-1}
                aria-hidden="true"
              />
              <button
                className="profile-secondary-button"
                type="button"
                onClick={() => profilePhotoInputRef.current?.click()}
                disabled={saving || photoUploading}
              >
                {profile.profilePhoto ? 'Replace Picture' : 'Choose Picture'}
              </button>
              {selectedPhoto && (
                <>
                  <span className="profile-photo-filename">{selectedPhoto.name}</span>
                  <button
                    className="button button-primary profile-photo-upload-button"
                    type="button"
                    onClick={handlePhotoUpload}
                    disabled={saving || photoUploading}
                  >
                    {photoUploading ? 'Uploading…' : 'Upload Picture'}
                  </button>
                </>
              )}
              {photoUploading && (
                <progress
                  className="profile-photo-progress"
                  max="100"
                  value={photoUploadProgress}
                  aria-label="Profile picture upload progress"
                />
              )}
              {photoError && <p className="profile-message profile-error" role="alert">{photoError}</p>}
              {photoSuccess && <p className="profile-message profile-success" role="status">{photoSuccess}</p>}
            </div>
          </div>
        </fieldset>

        {sections.map((section) => (
          <fieldset className="profile-section" key={section}>
            <legend>{section}</legend>
            {config.sectionDescriptions?.[section] && (
              <p className="profile-subsection-description">{config.sectionDescriptions[section]}</p>
            )}
            <div className="profile-field-grid">
              {config.fields
                .filter((field) => field.section === section)
                .map((field) => (
                  <div
                    className={`profile-field${field.type === 'textarea' || field.type === 'array' || field.type === 'array-select' ? ' profile-field-wide' : ''}`}
                    key={field.name}
                  >
                    {field.type === 'array-select' ? (
                      <span className="profile-field-label">{field.label}</span>
                    ) : (
                      <label htmlFor={`profile-${field.name}`}>{field.label}</label>
                    )}
                    <ProfileField
                      field={field}
                      value={profile[field.name]}
                      onChange={(value) => updateField(field.name, value)}
                      error={getFieldError(fieldErrors, field.name)}
                    />
                  </div>
                ))}
            </div>
          </fieldset>
        ))}

        <fieldset className="profile-section">
          <legend>Availability</legend>
          <div className="profile-availability">
            <div className="profile-field-grid availability-field-grid">
              <div className="profile-field">
                <label htmlFor="availability-timezone">Time zone</label>
                <input
                  id="availability-timezone"
                  list={role === 'MENTOR' ? 'profile-time-zone-options' : undefined}
                  value={profile.availability.timeZone || ''}
                  maxLength={80}
                  onChange={(event) =>
                    updateAvailability('timeZone', event.target.value)
                  }
                  placeholder="e.g. Africa/Johannesburg"
                />
                {role === 'MENTOR' && (
                  <datalist id="profile-time-zone-options">
                    {IANA_TIME_ZONES.map((timeZone) => <option key={timeZone} value={timeZone} />)}
                  </datalist>
                )}
              </div>
            </div>

            <div className="availability-schedule" aria-label="Weekly availability schedule">
              <div className="availability-schedule-header">
                <span className="profile-sub-label">Weekly schedule</span>
                <p className="availability-schedule-help">
                  Enable the days you are available and add clear From/To time ranges.
                </p>
              </div>
              <ul className="availability-week-list">
                {days.map(([day, label]) => {
                  const isAvailable = (profile.availability.days || []).includes(day);
                  return (
                    <li
                      className={`availability-day-row${isAvailable ? ' is-available' : ' is-unavailable'}`}
                      key={day}
                    >
                      <div className="availability-day-main">
                        <span className="availability-day-name">{label}</span>
                        <span
                          className={`availability-day-status${isAvailable ? ' status-available' : ' status-unavailable'}`}
                        >
                          {isAvailable ? 'Available' : 'Not available'}
                        </span>
                      </div>

                      <div className="availability-day-controls">
                        <label className="profile-checkbox availability-day-toggle">
                          <input
                            checked={isAvailable}
                            onChange={(event) => toggleAvailabilityDay(day, event.target.checked)}
                            type="checkbox"
                          />
                          <span>{isAvailable ? 'Available' : 'Mark available'}</span>
                        </label>
                      </div>

                      <div className="availability-day-times">
                        {isAvailable ? (
                          <>
                            {(profile.availability.timeSlots || [createEmptyTimeSlot()]).map((slot, index) => (
                              <div className="availability-slot-row" key={`${day}-slot-${index}`}>
                                <span className="availability-slot-label">
                                  {index === 0 ? 'Time range' : `Time range ${index + 1}`}
                                </span>
                                <div className="profile-time-range availability-time-range">
                                  <label>
                                    <span className="visually-hidden">{label} from time</span>
                                    <input
                                      aria-label={`${label} from time ${index + 1}`}
                                      type="time"
                                      value={slot.start || ''}
                                      onChange={(event) =>
                                        updateAvailabilitySlot(index, 'start', event.target.value)
                                      }
                                    />
                                  </label>
                                  <span className="availability-time-separator">to</span>
                                  <label>
                                    <span className="visually-hidden">{label} to time</span>
                                    <input
                                      aria-label={`${label} to time ${index + 1}`}
                                      type="time"
                                      value={slot.end || ''}
                                      onChange={(event) =>
                                        updateAvailabilitySlot(index, 'end', event.target.value)
                                      }
                                    />
                                  </label>
                                </div>
                                {(profile.availability.timeSlots || []).length > 1 ? (
                                  <button
                                    className="availability-slot-remove"
                                    type="button"
                                    onClick={() => removeAvailabilitySlot(index)}
                                  >
                                    Remove
                                  </button>
                                ) : null}
                              </div>
                            ))}
                            <div className="availability-slot-actions">
                              <button
                                className="profile-secondary-button"
                                type="button"
                                onClick={addAvailabilitySlot}
                                disabled={(profile.availability.timeSlots || []).length >= 8}
                              >
                                Add time slot
                              </button>
                              {(profile.availability.timeSlots || []).length >= 8 ? (
                                <span className="availability-slot-limit">Up to 8 time slots supported.</span>
                              ) : null}
                            </div>
                            <p className="availability-day-note">
                              Time ranges apply to all selected available days.
                            </p>
                          </>
                        ) : (
                          <p className="availability-unavailable-text">Not available</p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>

            {(getFieldError(fieldErrors, 'days') ||
              getFieldError(fieldErrors, 'timeZone') ||
              getFieldError(fieldErrors, 'timeSlots')) && (
              <span className="profile-field-error">
                {getFieldError(fieldErrors, 'days') ||
                  getFieldError(fieldErrors, 'timeZone') ||
                  getFieldError(fieldErrors, 'timeSlots')}
              </span>
            )}
          </div>
        </fieldset>

        <div className="profile-form-actions">
          <button className="button button-primary" disabled={saving || photoUploading} type="submit">
            {saving ? 'Saving profile…' : 'Save profile'}
          </button>
        </div>
      </form>
    </section>
  );
}
