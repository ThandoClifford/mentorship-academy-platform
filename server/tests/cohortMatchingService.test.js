import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { after, before, test } from 'node:test';
import '../config/env.js';
import AcademySettings from '../models/AcademySettings.js';
import AuditLog from '../models/AuditLog.js';
import Cohort from '../models/Cohort.js';
import CohortMembership from '../models/CohortMembership.js';
import MatchRecommendation from '../models/MatchRecommendation.js';
import MenteeProfile from '../models/MenteeProfile.js';
import MentorProfile from '../models/MentorProfile.js';
import MentorshipRelationship from '../models/MentorshipRelationship.js';
import User, { USER_ROLES } from '../models/User.js';
import { validateAIMatchingConfiguration } from '../config/aiMatching.js';
import {
  generateRecommendationsForCohort,
  reanalyzeRecommendationForCohort,
} from '../services/cohortMatchingService.js';
import {
  adjustRecommendation,
  approveRecommendation,
  createRecommendation,
  rejectRecommendation,
} from '../services/matchRecommendationService.js';

let connected = false;
let fixture;

function assertApiErrorStatus(statusCode) {
  return (error) => error.statusCode === statusCode;
}

async function createUser(key, role, isActive = true) {
  return User.create({
    firstName: 'Cohort',
    lastName: `Test ${key}`,
    email: `${key}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}@example.test`,
    password: 'LocalTestPassword123!',
    role,
    isActive,
  });
}

async function createCohort(admin, status = 'ENROLLING') {
  return Cohort.create({
    name: `Matching test ${crypto.randomBytes(3).toString('hex')}`,
    code: `matching-${crypto.randomBytes(8).toString('hex')}`,
    status,
    startsAt: new Date(Date.now() - 60_000),
    endsAt: new Date(Date.now() + 86_400_000),
    createdBy: admin._id,
    updatedBy: admin._id,
  });
}

async function addMembership(cohort, user, participantRole, admin, status = 'ENROLLED') {
  return CohortMembership.create({
    cohort: cohort._id,
    user: user._id,
    participantRole,
    status,
    assignedBy: admin._id,
  });
}

async function createScenario({
  status = 'ENROLLING',
  mentees = [fixture.mentee],
  mentors = [fixture.mentor],
  membershipStatus = 'ENROLLED',
} = {}) {
  const cohort = await createCohort(fixture.admin, status);
  const memberships = [];
  for (const mentee of mentees) {
    memberships.push(await addMembership(cohort, mentee, 'MENTEE', fixture.admin, membershipStatus));
  }
  for (const mentor of mentors) {
    memberships.push(await addMembership(cohort, mentor.user, 'MENTOR', fixture.admin, mentor.membershipStatus || membershipStatus));
  }
  return { cohort, memberships };
}

async function run(cohort, options) {
  return generateRecommendationsForCohort(cohort._id, fixture.admin._id, options);
}

before(async () => {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI must be configured for cohort matching tests.');
  const uri = new URL(process.env.MONGO_URI);
  const host = uri.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error('Cohort matching tests are restricted to a loopback MongoDB host.');
  }
  const originalDatabase = decodeURIComponent(uri.pathname.split('/').filter(Boolean)[0] || '');
  if (uri.username && !uri.searchParams.has('authSource')) {
    uri.searchParams.set('authSource', originalDatabase || 'admin');
  }
  uri.pathname = `/tma_cohort_matching_test_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  await mongoose.connect(uri.toString(), { serverSelectionTimeoutMS: 10000 });
  connected = true;
  await Promise.all([
    AcademySettings.init(),
    AuditLog.init(),
    Cohort.init(),
    CohortMembership.init(),
    MatchRecommendation.init(),
    MenteeProfile.init(),
    MentorProfile.init(),
    MentorshipRelationship.init(),
    User.init(),
  ]);

  const admin = await createUser('admin', USER_ROLES.ADMIN);
  const mentee = await createUser('mentee', USER_ROLES.MENTEE);
  const otherMentee = await createUser('other-mentee', USER_ROLES.MENTEE);
  const inactiveMentee = await createUser('inactive-mentee', USER_ROLES.MENTEE, false);
  const mentorUser = await createUser('mentor', USER_ROLES.MENTOR);
  const otherMentorUser = await createUser('other-mentor', USER_ROLES.MENTOR);
  const unapprovedMentorUser = await createUser('unapproved-mentor', USER_ROLES.MENTOR);
  const inactiveMentorUser = await createUser('inactive-mentor', USER_ROLES.MENTOR, false);
  const [
    mentor,
    otherMentor,
  ] = await Promise.all([
    MentorProfile.create({
      user: mentorUser._id,
      status: 'APPROVED',
      jobTitle: 'Product Director',
      company: 'Northstar',
      industry: 'Technology',
      location: 'Johannesburg',
      yearsOfExperience: 12,
      expertise: ['Product strategy'],
      skills: ['Product strategy', 'Leadership'],
      specialisations: ['Product'],
      experienceAreas: ['Leadership'],
      mentorshipAreas: ['Leadership', 'Product'],
      availability: {
        days: ['MONDAY'],
        timeZone: 'Africa/Johannesburg',
        timeSlots: [{ start: '09:00', end: '12:00' }],
      },
    }),
    MentorProfile.create({
      user: otherMentorUser._id,
      status: 'APPROVED',
      jobTitle: 'Analytics Lead',
      company: 'Northstar',
      industry: 'Technology',
      location: 'Cape Town',
      yearsOfExperience: 9,
      expertise: ['Data analysis'],
      skills: ['Data analysis', 'Leadership'],
      specialisations: ['Analytics'],
      experienceAreas: ['Leadership'],
      mentorshipAreas: ['Leadership'],
      availability: {
        days: ['MONDAY'],
        timeZone: 'Africa/Johannesburg',
        timeSlots: [{ start: '11:00', end: '14:00' }],
      },
    }),
  ]);
  await Promise.all([
    MentorProfile.create({ user: unapprovedMentorUser._id, status: 'PENDING', skills: ['Product strategy'] }),
    MentorProfile.create({ user: inactiveMentorUser._id, status: 'APPROVED', skills: ['Product strategy'] }),
    MenteeProfile.create({
      user: mentee._id,
      location: 'Johannesburg',
      careerStage: 'MID_CAREER',
      skills: ['Product strategy'],
      preferredMentorExpertise: ['Product strategy'],
      careerGoals: ['Leadership'],
      mentorshipGoals: ['Product'],
      interests: ['Product strategy'],
      industries: ['Technology'],
      preferredIndustry: ['Technology'],
      availability: {
        days: ['MONDAY'],
        timeZone: 'Africa/Johannesburg',
        timeSlots: [{ start: '09:00', end: '12:00' }],
      },
    }),
    MenteeProfile.create({
      user: otherMentee._id,
      location: 'Johannesburg',
      careerStage: 'EARLY_CAREER',
      skills: ['Product strategy'],
      careerGoals: ['Leadership'],
      mentorshipGoals: ['Product'],
      interests: ['Product strategy'],
      industries: ['Technology'],
      availability: { days: ['MONDAY'], timeZone: 'Africa/Johannesburg' },
    }),
    MenteeProfile.create({ user: inactiveMentee._id, skills: ['Product strategy'] }),
    AcademySettings.create({
      key: 'academy',
      cohortManagementEnabled: true,
      aiMatchmakingEnabled: true,
      minimumMatchScore: 0,
      maxMenteesPerMentor: 10,
    }),
  ]);
  fixture = {
    admin,
    mentee,
    otherMentee,
    inactiveMentee,
    mentor: { user: mentorUser, profile: mentor },
    otherMentor: { user: otherMentorUser, profile: otherMentor },
    unapprovedMentor: { user: unapprovedMentorUser },
    inactiveMentor: { user: inactiveMentorUser },
  };
});

after(async () => {
  if (!connected) return;
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('rejects invalid cohort IDs and cohorts outside ENROLLING/ACTIVE', async () => {
  await assert.rejects(
    generateRecommendationsForCohort('not-an-object-id', fixture.admin._id),
    assertApiErrorStatus(400),
  );
  await assert.rejects(
    generateRecommendationsForCohort(new mongoose.Types.ObjectId(), fixture.admin._id),
    assertApiErrorStatus(404),
  );
  for (const status of ['DRAFT', 'COMPLETED', 'CANCELLED']) {
    const { cohort } = await createScenario({ status });
    await assert.rejects(run(cohort), assertApiErrorStatus(409));
  }
});

test('returns a run summary when the cohort has no eligible mentees', async () => {
  const { cohort } = await createScenario({ mentees: [], mentors: [fixture.mentor] });
  const summary = await run(cohort);
  assert.equal(summary.eligibleMentees, 0);
  assert.equal(summary.recommendationsCreated, 0);
});

test('returns a run summary when the cohort has no eligible mentors', async () => {
  const { cohort } = await createScenario({ mentees: [fixture.mentee], mentors: [] });
  const summary = await run(cohort);
  assert.equal(summary.eligibleMentors, 0);
  assert.equal(summary.recommendationsCreated, 0);
});

test('excludes unapproved, removed, and inactive mentors', async () => {
  const { cohort } = await createScenario({
    mentees: [fixture.mentee],
    mentors: [
      fixture.unapprovedMentor,
      { ...fixture.mentor, membershipStatus: 'REMOVED' },
      fixture.inactiveMentor,
    ],
  });
  const summary = await run(cohort);
  assert.equal(summary.eligibleMentors, 0);
  assert.equal(summary.recommendationsCreated, 0);
  assert.equal(summary.skippedMentors, 3);
});

test('excludes removed memberships and inactive mentee accounts', async () => {
  const { cohort } = await createScenario({
    mentees: [fixture.inactiveMentee],
    mentors: [{ ...fixture.mentor, membershipStatus: 'REMOVED' }],
  });
  let analyzed = 0;
  const summary = await run(cohort, {
    aiEnabled: true,
    analyzer: async () => { analyzed += 1; },
  });
  assert.equal(summary.eligibleMentees, 0);
  assert.equal(summary.eligibleMentors, 0);
  assert.equal(summary.recommendationsCreated, 0);
  assert.equal(analyzed, 0);
});

test('uses mentor capacity and existing availability data', async () => {
  await AcademySettings.updateOne({ key: 'academy' }, { $set: { maxMenteesPerMentor: 1 } });
  const { cohort, memberships } = await createScenario({
    mentees: [fixture.mentee],
    mentors: [fixture.mentor, fixture.otherMentor],
  });
  const menteeMembership = memberships.find(({ participantRole }) => participantRole === 'MENTEE');
  await MentorshipRelationship.create({
    mentee: fixture.otherMentee._id,
    mentor: fixture.mentor.user._id,
    requestedBy: fixture.otherMentee._id,
    status: 'ACTIVE',
  });
  const summary = await run(cohort);
  const recommendation = await MatchRecommendation.findOne({ cohort: cohort._id }).lean();
  assert.equal(summary.recommendationsCreated, 1);
  assert.equal(String(recommendation.menteeMembership), String(menteeMembership._id));
  assert.equal(String(recommendation.mentorMembership), String(
    memberships.find(({ participantRole, user }) => participantRole === 'MENTOR' && String(user) === String(fixture.otherMentor.user._id))._id,
  ));
  assert.equal(recommendation.scoreBreakdown.availability, 100);
  assert.equal(recommendation.scoreBreakdown.availabilitySlots, 100);
});

test('does not send candidates to AI when mentor capacity excludes them', async () => {
  await AcademySettings.updateOne({ key: 'academy' }, { $set: { maxMenteesPerMentor: 1 } });
  try {
    const { cohort } = await createScenario({
      mentees: [fixture.mentee],
      mentors: [fixture.mentor],
    });
    const capacityMentee = await createUser('capacity-reservation', USER_ROLES.MENTEE);
    await MentorshipRelationship.create({
      mentee: capacityMentee._id,
      mentor: fixture.mentor.user._id,
      requestedBy: capacityMentee._id,
      status: 'ACTIVE',
    });
    let analyzed = 0;
    const summary = await run(cohort, {
      aiEnabled: true,
      analyzer: async () => { analyzed += 1; },
    });

    assert.equal(analyzed, 0);
    assert.equal(summary.recommendationsCreated, 0);
  } finally {
    await AcademySettings.updateOne({ key: 'academy' }, { $set: { maxMenteesPerMentor: 10 } });
  }
});

test('AI failure persists an explicit status and falls back to the deterministic score', async () => {
  const { cohort } = await createScenario();
  const summary = await run(cohort, {
    aiEnabled: true,
    analyzer: async () => {
      const error = new Error('Provider unavailable');
      error.code = 'AI_PROVIDER_ERROR';
      throw error;
    },
  });
  const recommendation = await MatchRecommendation.findOne({
    cohort: cohort._id,
    matchingRun: summary.matchingRun,
  }).lean();

  assert.equal(summary.aiAnalysisFailures, 1);
  assert.equal(recommendation.aiAnalysis.status, 'AI_ANALYSIS_FAILED');
  assert.equal(recommendation.aiAnalysis.errorCode, 'AI_PROVIDER_ERROR');
  assert.equal(recommendation.compatibilityScore, recommendation.scoreBreakdown.deterministic);
  assert.equal(recommendation.reviewStatus, 'PENDING');
  assert.equal(await MentorshipRelationship.countDocuments({ cohort: cohort._id }), 0);
});

test('timeout and malformed AI responses fall back to deterministic recommendations', async () => {
  for (const errorCode of ['AI_TIMEOUT', 'AI_RESPONSE_INVALID']) {
    const { cohort } = await createScenario();
    const summary = await run(cohort, {
      aiEnabled: true,
      analyzer: async () => {
        const error = new Error(`Simulated ${errorCode}`);
        error.code = errorCode;
        throw error;
      },
    });
    const recommendation = await MatchRecommendation.findOne({
      cohort: cohort._id,
      matchingRun: summary.matchingRun,
    }).lean();
    assert.equal(recommendation.aiAnalysis.status, 'AI_ANALYSIS_FAILED');
    assert.equal(recommendation.aiAnalysis.errorCode, errorCode);
    assert.equal(recommendation.compatibilityScore, recommendation.scoreBreakdown.deterministic);
    assert.equal(recommendation.reviewStatus, 'PENDING');
  }
});

test('successful AI analysis combines scores but leaves the recommendation pending and creates no relationship', async () => {
  const { cohort } = await createScenario();
  const summary = await run(cohort, {
    aiEnabled: true,
    analyzer: async ({ deterministicScore }) => ({
      analysis: {
        compatibilityScore: 100,
        confidence: 90,
        strengths: ['Strong expertise alignment.'],
        developmentOpportunities: ['Explore leadership skills.'],
        sharedInterests: ['Product strategy'],
        reason: 'The profiles align on product leadership.',
      },
      combinedScore: Math.round(deterministicScore * 0.4 + 100 * 0.6),
      provider: 'openai',
      model: 'test-model',
      generatedAt: new Date(),
      promptVersion: 'test-prompt',
    }),
  });
  const recommendation = await MatchRecommendation.findOne({
    cohort: cohort._id,
    matchingRun: summary.matchingRun,
  }).lean();

  assert.equal(recommendation.aiAnalysis.status, 'AI_ANALYSIS_SUCCEEDED');
  assert.equal(recommendation.aiAnalysis.compatibilityScore, 100);
  assert.equal(recommendation.compatibilityScore, Math.round(
    recommendation.scoreBreakdown.deterministic * 0.4 + 100 * 0.6,
  ));
  assert.equal(recommendation.reviewStatus, 'PENDING');
  assert.equal(await MentorshipRelationship.countDocuments({ cohort: cohort._id }), 0);
});

test('reserves capacity for approved recommendations in ongoing cohorts', async () => {
  await AcademySettings.updateOne({ key: 'academy' }, { $set: { maxMenteesPerMentor: 1 } });
  const reservedScenario = await createScenario({
    mentees: [fixture.otherMentee],
    mentors: [fixture.otherMentor],
    status: 'ACTIVE',
  });
  const reservedMenteeMembership = reservedScenario.memberships.find(
    ({ participantRole }) => participantRole === 'MENTEE',
  );
  const reservedMentorMembership = reservedScenario.memberships.find(
    ({ participantRole }) => participantRole === 'MENTOR',
  );
  const reserved = await createRecommendation({
    cohort: reservedScenario.cohort._id,
    menteeMembership: reservedMenteeMembership._id,
    mentorMembership: reservedMentorMembership._id,
    matchingRun: crypto.randomUUID(),
    compatibilityScore: 90,
    reasons: ['Approved capacity reservation test.'],
  });
  await approveRecommendation(fixture.admin._id, reservedScenario.cohort._id, reserved.id);

  const currentScenario = await createScenario({
    mentees: [fixture.mentee],
    mentors: [fixture.otherMentor],
  });
  const summary = await run(currentScenario.cohort);
  assert.equal(summary.eligibleMentors, 1);
  assert.equal(summary.skippedMentors, 1);
  assert.equal(summary.recommendationsCreated, 0);
});

test('creates persisted recommendations sharing a unique matchingRun and audits the generation', async () => {
  await AcademySettings.updateOne({ key: 'academy' }, { $set: { maxMenteesPerMentor: 10 } });
  const { cohort } = await createScenario({
    mentees: [fixture.mentee, fixture.otherMentee],
    mentors: [fixture.mentor, fixture.otherMentor],
    status: 'ACTIVE',
  });
  const firstRun = await run(cohort);
  const persisted = await MatchRecommendation.find({ cohort: cohort._id }).lean();
  assert.equal(firstRun.recommendationsCreated, 2);
  assert.ok(persisted.every(({ matchingRun }) => matchingRun === firstRun.matchingRun));
  assert.ok(persisted.every(({ reasons }) => reasons.length > 0));
  assert.ok(persisted.every(({ reasons }) => !reasons.includes('General compatibility based on available profile information.')));
  assert.ok(firstRun.matchingRun);
  const audit = await AuditLog.findOne({ entityId: cohort._id, action: 'COHORT_MATCHING_GENERATED' }).lean();
  assert.equal(audit.metadata.matchingRun, firstRun.matchingRun);
  assert.equal(audit.metadata.recommendationsCreated, 2);

  const secondRun = await run(cohort);
  assert.notEqual(secondRun.matchingRun, firstRun.matchingRun);
});

test('preserves approved pairings and generates a later run only for unresolved mentees', async () => {
  const { cohort } = await createScenario({
    mentees: [fixture.mentee, fixture.otherMentee],
    mentors: [fixture.mentor, fixture.otherMentor],
  });
  await run(cohort);
  const firstRunRecommendations = await MatchRecommendation.find({ cohort: cohort._id }).sort({ createdAt: 1 }).lean();
  const fixedRecommendation = firstRunRecommendations[0];
  await approveRecommendation(fixture.admin._id, cohort._id, fixedRecommendation._id);

  const secondSummary = await run(cohort);
  const secondRunRecommendations = await MatchRecommendation.find({
    cohort: cohort._id,
    matchingRun: secondSummary.matchingRun,
  }).lean();
  assert.equal(secondSummary.recommendationsCreated, 1);
  assert.equal(
    String(secondRunRecommendations[0].menteeMembership),
    String(firstRunRecommendations[1].menteeMembership),
  );
  const stillApproved = await MatchRecommendation.findById(fixedRecommendation._id).lean();
  assert.equal(stillApproved.reviewStatus, 'APPROVED');
  assert.equal(String(stillApproved.mentorMembership), String(fixedRecommendation.mentorMembership));
});

test('allows a later run to create a pending recommendation after rejection', async () => {
  const { cohort } = await createScenario();
  const firstRun = await run(cohort);
  const rejected = await MatchRecommendation.findOne({
    cohort: cohort._id,
    matchingRun: firstRun.matchingRun,
  }).lean();
  await rejectRecommendation(fixture.admin._id, cohort._id, rejected._id, {
    reason: 'Rejected for the next-run scenario.',
  });

  const secondRun = await run(cohort);
  const laterRecommendation = await MatchRecommendation.findOne({
    cohort: cohort._id,
    matchingRun: secondRun.matchingRun,
  }).lean();
  assert.ok(laterRecommendation);
  assert.equal(laterRecommendation.reviewStatus, 'PENDING');
  assert.equal(String(laterRecommendation.menteeMembership), String(rejected.menteeMembership));
});

test('repeated generation creates separate historical runs without corrupting recommendations', async () => {
  const { cohort } = await createScenario();
  const first = await run(cohort);
  const second = await run(cohort);
  assert.notEqual(first.matchingRun, second.matchingRun);
  assert.equal(
    await MatchRecommendation.countDocuments({ cohort: cohort._id }),
    first.recommendationsCreated + second.recommendationsCreated,
  );
  assert.equal(
    await MatchRecommendation.countDocuments({ cohort: cohort._id, reviewStatus: 'APPROVED' }),
    0,
  );
});

test('generation does not create mentorship relationships', async () => {
  const { cohort } = await createScenario();
  await run(cohort);
  assert.equal(await MentorshipRelationship.countDocuments({ cohort: cohort._id }), 0);
});

test('only analyzes the deterministic top-N candidates for each mentee', async () => {
  const originalLimit = process.env.AI_MATCHING_MAX_CANDIDATES;
  process.env.AI_MATCHING_MAX_CANDIDATES = '2';
  try {
    const additionalMentors = await Promise.all(Array.from({ length: 5 }, async (_, index) => {
      const user = await createUser(`shortlist-mentor-${index}`, USER_ROLES.MENTOR);
      const profile = await MentorProfile.create({
        user: user._id,
        status: 'APPROVED',
        jobTitle: 'Product Director',
        industry: 'Technology',
        location: 'Johannesburg',
        yearsOfExperience: 12,
        expertise: ['Product strategy'],
        skills: ['Product strategy', 'Leadership'],
        specialisations: ['Product'],
        experienceAreas: ['Leadership'],
        mentorshipAreas: ['Leadership', 'Product'],
        availability: {
          days: ['MONDAY'],
          timeZone: 'Africa/Johannesburg',
          timeSlots: [{ start: '09:00', end: '12:00' }],
        },
      });
      return { user, profile };
    }));
    const { cohort } = await createScenario({
      mentees: [fixture.mentee],
      mentors: [fixture.mentor, fixture.otherMentor, ...additionalMentors],
    });
    let analyzed = 0;
    const summary = await run(cohort, {
      aiEnabled: true,
      analyzer: async ({ deterministicScore }) => {
        analyzed += 1;
        return {
          analysis: {
            compatibilityScore: 90,
            confidence: 90,
            strengths: ['Shared expertise'],
            developmentOpportunities: ['Leadership'],
            sharedInterests: ['Product'],
            reason: 'Strong alignment.',
          },
          combinedScore: Math.round(deterministicScore * 0.4 + 90 * 0.6),
          provider: 'openai',
          model: 'test-model',
          generatedAt: new Date(),
          promptVersion: 'test-prompt',
        };
      },
    });

    assert.equal(analyzed, 2);
    const recommendation = await MatchRecommendation.findOne({
      cohort: cohort._id,
      matchingRun: summary.matchingRun,
    }).lean();
    assert.equal(recommendation.aiAnalysis.shortlistedForAI, true);
    assert.equal(recommendation.aiAnalysis.analysisSource, 'COHORT_SHORTLIST');
    assert.ok(recommendation.aiAnalysis.candidateRankBeforeAI <= 2);
    assert.equal(recommendation.aiAnalysis.deterministicScoreBeforeAI, recommendation.scoreBreakdown.deterministic);
  } finally {
    if (originalLimit === undefined) delete process.env.AI_MATCHING_MAX_CANDIDATES;
    else process.env.AI_MATCHING_MAX_CANDIDATES = originalLimit;
  }
});

test('allows an adjusted candidate to be re-analyzed without approving or creating a relationship', async () => {
  const original = {
    enabled: process.env.AI_MATCHING_ENABLED,
    provider: process.env.AI_PROVIDER,
    apiKey: process.env.OPENAI_API_KEY,
    model: process.env.AI_MATCHING_MODEL,
  };
  try {
    process.env.AI_MATCHING_ENABLED = 'true';
    process.env.AI_PROVIDER = 'openai';
    process.env.OPENAI_API_KEY = 'test-only-key';
    process.env.AI_MATCHING_MODEL = 'test-model';
    validateAIMatchingConfiguration({ logger: { warn() {} } });

    const { cohort, memberships } = await createScenario({
      mentees: [fixture.mentee],
      mentors: [fixture.mentor, fixture.otherMentor],
    });
    const menteeMembership = memberships.find(({ participantRole }) => participantRole === 'MENTEE');
    const mentorMemberships = memberships.filter(({ participantRole }) => participantRole === 'MENTOR');
    const recommendation = await createRecommendation({
      cohort: cohort._id,
      menteeMembership: menteeMembership._id,
      mentorMembership: mentorMemberships[0]._id,
      matchingRun: crypto.randomUUID(),
      compatibilityScore: 80,
      scoreBreakdown: { deterministic: 80 },
      reasons: ['Existing deterministic result.'],
    });
    await adjustRecommendation(fixture.admin._id, cohort._id, recommendation.id, {
      reason: 'Administrator selected another eligible mentor.',
      mentorMembership: String(mentorMemberships[1]._id),
    });
    let analyzed = 0;
    const reanalyzed = await reanalyzeRecommendationForCohort(
      cohort._id,
      recommendation.id,
      fixture.admin._id,
      {
        analyzer: async ({ deterministicScore }) => {
          analyzed += 1;
          return {
            analysis: {
              compatibilityScore: 90,
              confidence: 90,
              strengths: ['Shared expertise'],
              developmentOpportunities: ['Leadership'],
              sharedInterests: ['Product'],
              reason: 'Strong alignment.',
            },
            combinedScore: Math.round(deterministicScore * 0.4 + 90 * 0.6),
            provider: 'openai',
            model: 'test-model',
            generatedAt: new Date(),
            promptVersion: 'test-prompt',
          };
        },
      },
    );
    assert.equal(analyzed, 1);
    assert.equal(reanalyzed.aiAnalysis.status, 'AI_ANALYSIS_SUCCEEDED');
    assert.equal(reanalyzed.aiAnalysis.analysisSource, 'ADMIN_REANALYSIS');
    assert.equal(reanalyzed.reviewStatus, 'ADJUSTED');
    assert.equal(await MentorshipRelationship.countDocuments({ cohort: cohort._id }), 0);
  } finally {
    for (const [field, value] of Object.entries({
      AI_MATCHING_ENABLED: original.enabled,
      AI_PROVIDER: original.provider,
      OPENAI_API_KEY: original.apiKey,
      AI_MATCHING_MODEL: original.model,
    })) {
      if (value === undefined) delete process.env[field];
      else process.env[field] = value;
    }
  }
});

test('AI enabled with a missing API key falls back to deterministic recommendations', async () => {
  const original = {
    enabled: process.env.AI_MATCHING_ENABLED,
    provider: process.env.AI_PROVIDER,
    apiKey: process.env.OPENAI_API_KEY,
    model: process.env.AI_MATCHING_MODEL,
  };
  try {
    process.env.AI_MATCHING_ENABLED = 'true';
    process.env.AI_PROVIDER = 'openai';
    process.env.OPENAI_API_KEY = '';
    process.env.AI_MATCHING_MODEL = 'test-model';
    validateAIMatchingConfiguration({ logger: { warn() {} } });

    const { cohort } = await createScenario();
    let analyzed = 0;
    const summary = await run(cohort, { analyzer: async () => { analyzed += 1; } });
    const recommendation = await MatchRecommendation.findOne({
      cohort: cohort._id,
      matchingRun: summary.matchingRun,
    }).lean();
    assert.equal(analyzed, 0);
    assert.equal(recommendation.aiAnalysis.status, 'DETERMINISTIC_ONLY');
    assert.equal(recommendation.compatibilityScore, recommendation.scoreBreakdown.deterministic);
  } finally {
    for (const [field, value] of Object.entries({
      AI_MATCHING_ENABLED: original.enabled,
      AI_PROVIDER: original.provider,
      OPENAI_API_KEY: original.apiKey,
      AI_MATCHING_MODEL: original.model,
    })) {
      if (value === undefined) delete process.env[field];
      else process.env[field] = value;
    }
  }
});
