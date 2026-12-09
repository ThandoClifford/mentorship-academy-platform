import mongoose from 'mongoose';
import Cohort from '../models/Cohort.js';
import CohortMembership from '../models/CohortMembership.js';
import MatchRecommendation, {
  AI_ANALYSIS_STATUSES,
  MATCH_RECOMMENDATION_REVIEW_STATUSES,
} from '../models/MatchRecommendation.js';
import User, { USER_ROLES } from '../models/User.js';
import ApiError from '../utils/ApiError.js';
import { logAdminAction } from './auditService.js';
import {
  establishCohortPairing,
  rollbackCohortPairing,
} from './cohortPairingService.js';

const ACTIVE_MEMBERSHIP_STATUSES = ['ENROLLED', 'ACTIVE'];
const REVIEWABLE_STATUSES = ['PENDING', 'ADJUSTED', 'APPROVED'];
const REVIEW_TRANSITIONS = Object.freeze({
  PENDING: ['APPROVED', 'REJECTED', 'ADJUSTED'],
  ADJUSTED: ['APPROVED', 'REJECTED', 'ADJUSTED'],
  APPROVED: ['ADJUSTED'],
  REJECTED: [],
});
const MAX_PAGE_SIZE = 100;
let supportsTransactionsCache;

const REVIEW_ACTIONS = Object.freeze({
  APPROVED: 'MATCH_RECOMMENDATION_APPROVED',
  REJECTED: 'MATCH_RECOMMENDATION_REJECTED',
  ADJUSTED: 'MATCH_RECOMMENDATION_ADJUSTED',
});

function sessionOptions(session) {
  return session ? { session } : {};
}

function requireValidId(value, field) {
  if (!mongoose.isValidObjectId(value)) throw new ApiError(400, `Invalid ${field}.`);
}

function parsePagination(query = {}) {
  const page = Number(query.page ?? 1);
  const limit = Number(query.limit ?? 20);
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1) {
    throw new ApiError(400, 'Page and limit must be positive integers.');
  }
  const safeLimit = Math.min(limit, MAX_PAGE_SIZE);
  return { page, limit: safeLimit, skip: (page - 1) * safeLimit };
}

function normalizeText(value, field, { required = false, maxLength }) {
  if (typeof value !== 'string') throw new ApiError(400, `${field} must be text.`);
  const normalized = value.trim();
  if ((required && !normalized) || normalized.length > maxLength) {
    throw new ApiError(400, `${field} is invalid.`);
  }
  return normalized;
}

function normalizeTextArray(value, field, { maxItems = 100, maxItemLength = 1000 } = {}) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new ApiError(400, `${field} must be an array of text values.`);
  }
  return value.map((item) => normalizeText(item, field, { maxLength: maxItemLength })).filter(Boolean);
}

function normalizeScoreBreakdown(value) {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value) || value instanceof Date) {
    throw new ApiError(400, 'scoreBreakdown must be an object of scores.');
  }
  const entries = Object.entries(value);
  if (entries.length > 50 || entries.some(([key, score]) => (
    !key.trim() || key.length > 80 || typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100
  ))) {
    throw new ApiError(400, 'scoreBreakdown contains an invalid score.');
  }
  return Object.fromEntries(entries);
}

function normalizeScore(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new ApiError(400, 'compatibilityScore must be a number from 0 to 100.');
  }
  return value;
}

function normalizeAIAnalysis(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError(400, 'aiAnalysis must be an object.');
  }
  const allowedFields = new Set([
    'status',
    'provider',
    'model',
    'compatibilityScore',
    'confidence',
    'strengths',
    'developmentOpportunities',
    'sharedInterests',
    'reason',
    'generatedAt',
    'promptVersion',
    'errorCode',
    'candidateRankBeforeAI',
    'deterministicScoreBeforeAI',
    'shortlistedForAI',
    'analysisSource',
    'staleReason',
  ]);
  if (Object.keys(value).some((field) => !allowedFields.has(field))) {
    throw new ApiError(400, 'aiAnalysis contains unsupported fields.');
  }
  const status = value.status || 'DETERMINISTIC_ONLY';
  if (!AI_ANALYSIS_STATUSES.includes(status)) {
    throw new ApiError(400, 'aiAnalysis status is invalid.');
  }
  const result = {
    status,
    provider: normalizeText(value.provider ?? '', 'aiAnalysis.provider', { maxLength: 80 }),
    model: normalizeText(value.model ?? '', 'aiAnalysis.model', { maxLength: 120 }),
    compatibilityScore: value.compatibilityScore == null ? null : normalizeScore(value.compatibilityScore),
    confidence: value.confidence == null ? null : normalizeScore(value.confidence),
    strengths: normalizeTextArray(value.strengths, 'aiAnalysis.strengths'),
    developmentOpportunities: normalizeTextArray(
      value.developmentOpportunities,
      'aiAnalysis.developmentOpportunities',
    ),
    sharedInterests: normalizeTextArray(value.sharedInterests, 'aiAnalysis.sharedInterests'),
    reason: normalizeText(value.reason ?? '', 'aiAnalysis.reason', { maxLength: 1000 }),
    generatedAt: value.generatedAt ?? null,
    promptVersion: normalizeText(value.promptVersion ?? '', 'aiAnalysis.promptVersion', { maxLength: 120 }),
    errorCode: normalizeText(value.errorCode ?? '', 'aiAnalysis.errorCode', { maxLength: 80 }),
    candidateRankBeforeAI: value.candidateRankBeforeAI ?? null,
    deterministicScoreBeforeAI: value.deterministicScoreBeforeAI == null
      ? null
      : normalizeScore(value.deterministicScoreBeforeAI),
    shortlistedForAI: value.shortlistedForAI ?? false,
    analysisSource: value.analysisSource ?? '',
    staleReason: normalizeText(value.staleReason ?? '', 'aiAnalysis.staleReason', { maxLength: 120 }),
  };
  if (
    result.candidateRankBeforeAI !== null &&
    (!Number.isInteger(result.candidateRankBeforeAI) || result.candidateRankBeforeAI < 1)
  ) {
    throw new ApiError(400, 'aiAnalysis.candidateRankBeforeAI must be a positive integer or null.');
  }
  if (typeof result.shortlistedForAI !== 'boolean') {
    throw new ApiError(400, 'aiAnalysis.shortlistedForAI must be a boolean.');
  }
  if (!['', 'COHORT_SHORTLIST', 'ADMIN_REANALYSIS'].includes(result.analysisSource)) {
    throw new ApiError(400, 'aiAnalysis.analysisSource is invalid.');
  }
  if (result.generatedAt !== null && Number.isNaN(new Date(result.generatedAt).getTime())) {
    throw new ApiError(400, 'aiAnalysis.generatedAt must be a valid date.');
  }
  if (
    status === 'AI_ANALYSIS_SUCCEEDED' &&
    (!result.provider || !result.model || result.compatibilityScore === null ||
      result.confidence === null || !result.generatedAt || !result.promptVersion ||
      result.deterministicScoreBeforeAI === null || !result.analysisSource)
  ) {
    throw new ApiError(400, 'Successful aiAnalysis is missing required metadata.');
  }
  if (
    status === 'AI_ANALYSIS_SUCCEEDED' &&
    (!Number.isInteger(result.compatibilityScore) || !Number.isInteger(result.confidence))
  ) {
    throw new ApiError(400, 'Successful aiAnalysis scores must be integers.');
  }
  if (status === 'AI_ANALYSIS_FAILED' && !result.errorCode) {
    throw new ApiError(400, 'Failed aiAnalysis must include an error code.');
  }
  if (status === 'STALE' && !result.staleReason) {
    throw new ApiError(400, 'Stale aiAnalysis must include a stale reason.');
  }
  return result;
}

function idOf(reference) {
  if (!reference) return null;
  return String(reference?._id || reference);
}

function serializeMembership(membership) {
  if (!membership) return null;
  if (!membership.participantRole) return idOf(membership);
  const user = membership.user?._id
    ? {
      id: String(membership.user._id),
      firstName: membership.user.firstName,
      lastName: membership.user.lastName,
      email: membership.user.email,
    }
    : membership.user;
  return {
    id: String(membership._id),
    participantRole: membership.participantRole,
    status: membership.status,
    user,
  };
}

function toRecommendation(recommendation) {
  if (!recommendation) return null;
  const aiAnalysis = recommendation.aiAnalysis || {};
  return {
    id: String(recommendation._id),
    cohort: idOf(recommendation.cohort),
    menteeMembership: serializeMembership(recommendation.menteeMembership),
    mentorMembership: serializeMembership(recommendation.mentorMembership),
    matchingRun: recommendation.matchingRun,
    compatibilityScore: recommendation.compatibilityScore,
    scoreBreakdown: recommendation.scoreBreakdown || {},
    sharedInterests: recommendation.sharedInterests || [],
    developmentOpportunities: recommendation.developmentOpportunities || [],
    reasons: recommendation.reasons || [],
    aiAnalysis: {
      status: aiAnalysis.status || 'DETERMINISTIC_ONLY',
      provider: aiAnalysis.provider || '',
      model: aiAnalysis.model || '',
      compatibilityScore: aiAnalysis.compatibilityScore ?? null,
      confidence: aiAnalysis.confidence ?? null,
      strengths: aiAnalysis.strengths || [],
      developmentOpportunities: aiAnalysis.developmentOpportunities || [],
      sharedInterests: aiAnalysis.sharedInterests || [],
      reason: aiAnalysis.reason || '',
      generatedAt: aiAnalysis.generatedAt || null,
      promptVersion: aiAnalysis.promptVersion || '',
      candidateRankBeforeAI: aiAnalysis.candidateRankBeforeAI ?? null,
      deterministicScoreBeforeAI: aiAnalysis.deterministicScoreBeforeAI ?? null,
      shortlistedForAI: aiAnalysis.shortlistedForAI || false,
      analysisSource: aiAnalysis.analysisSource || '',
      staleReason: aiAnalysis.staleReason || '',
    },
    reviewStatus: recommendation.reviewStatus,
    reviewedBy: recommendation.reviewedBy,
    reviewedAt: recommendation.reviewedAt,
    rejectionReason: recommendation.rejectionReason || '',
    adjustmentHistory: recommendation.adjustmentHistory || [],
    createdAt: recommendation.createdAt,
    updatedAt: recommendation.updatedAt,
  };
}

async function loadCohort(cohortId, session) {
  requireValidId(cohortId, 'cohort ID');
  let query = Cohort.findById(cohortId);
  if (session) query = query.session(session);
  const cohort = await query;
  if (!cohort) throw new ApiError(404, 'Cohort not found.');
  return cohort;
}

async function loadRecommendation(cohortId, recommendationId, session) {
  requireValidId(recommendationId, 'recommendation ID');
  let query = MatchRecommendation.findOne({ _id: recommendationId, cohort: cohortId });
  if (session) query = query.session(session);
  const recommendation = await query;
  if (!recommendation) throw new ApiError(404, 'Match recommendation not found.');
  return recommendation;
}

async function validateMembership(cohortId, membershipId, role, session) {
  requireValidId(membershipId, `${role.toLowerCase()} membership ID`);
  let query = CohortMembership.findById(membershipId);
  if (session) query = query.session(session);
  const membership = await query;
  if (!membership) throw new ApiError(400, 'A referenced cohort membership does not exist.');
  if (String(membership.cohort) !== String(cohortId)) {
    throw new ApiError(400, 'Both cohort memberships must belong to the requested cohort.');
  }
  if (membership.participantRole !== role) {
    throw new ApiError(400, `The ${role.toLowerCase()} membership has the wrong participant role.`);
  }
  if (!ACTIVE_MEMBERSHIP_STATUSES.includes(membership.status)) {
    throw new ApiError(409, 'Removed or inactive memberships cannot be recommended.');
  }
  return membership;
}

async function validateMembershipPair(cohortId, menteeMembershipId, mentorMembershipId, session) {
  const menteeMembership = await validateMembership(cohortId, menteeMembershipId, 'MENTEE', session);
  const mentorMembership = await validateMembership(cohortId, mentorMembershipId, 'MENTOR', session);
  return { menteeMembership, mentorMembership };
}

async function requireActiveAdmin(actorId, session) {
  if (!mongoose.isValidObjectId(actorId)) throw new ApiError(403, 'Only administrators can review recommendations.');
  let query = User.findById(actorId).select('role isActive');
  if (session) query = query.session(session);
  const actor = await query.lean();
  if (!actor || !actor.isActive || actor.role !== USER_ROLES.ADMIN) {
    throw new ApiError(403, 'Only administrators can review recommendations.');
  }
  return actor;
}

function snapshotRecommendation(recommendation) {
  const aiAnalysis = recommendation.aiAnalysis?.toObject
    ? recommendation.aiAnalysis.toObject()
    : recommendation.aiAnalysis || {};
  return {
    menteeMembership: idOf(recommendation.menteeMembership),
    mentorMembership: idOf(recommendation.mentorMembership),
    compatibilityScore: recommendation.compatibilityScore,
    scoreBreakdown: recommendation.scoreBreakdown || {},
    sharedInterests: [...(recommendation.sharedInterests || [])],
    developmentOpportunities: [...(recommendation.developmentOpportunities || [])],
    reasons: [...(recommendation.reasons || [])],
    aiAnalysis: {
      ...aiAnalysis,
      strengths: [...(aiAnalysis.strengths || [])],
      developmentOpportunities: [...(aiAnalysis.developmentOpportunities || [])],
      sharedInterests: [...(aiAnalysis.sharedInterests || [])],
    },
  };
}

async function supportsTransactions() {
  if (supportsTransactionsCache === undefined) {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    supportsTransactionsCache = Boolean(hello.setName || hello.msg === 'isdbgrid');
  }
  return supportsTransactionsCache;
}

async function withTransactionIfSupported(work) {
  if (!(await supportsTransactions())) return work(null);
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

function mapDuplicateKey(error, message) {
  if (error?.code === 11000) throw new ApiError(409, message);
  throw error;
}

export async function createRecommendation(payload = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ApiError(400, 'Recommendation data must be an object.');
  }
  const allowedFields = new Set([
    'cohort',
    'menteeMembership',
    'mentorMembership',
    'matchingRun',
    'compatibilityScore',
    'scoreBreakdown',
    'sharedInterests',
    'developmentOpportunities',
    'reasons',
    'aiAnalysis',
  ]);
  const unsupported = Object.keys(payload).filter((field) => !allowedFields.has(field));
  if (unsupported.length) throw new ApiError(400, `Unsupported recommendation fields: ${unsupported.join(', ')}.`);

  requireValidId(payload.cohort, 'cohort ID');
  const matchingRun = normalizeText(payload.matchingRun, 'matchingRun', { required: true, maxLength: 120 });
  const compatibilityScore = normalizeScore(payload.compatibilityScore);
  const scoreBreakdown = normalizeScoreBreakdown(payload.scoreBreakdown);
  const sharedInterests = normalizeTextArray(payload.sharedInterests, 'sharedInterests', { maxItemLength: 300 });
  const developmentOpportunities = normalizeTextArray(payload.developmentOpportunities, 'developmentOpportunities');
  const reasons = normalizeTextArray(payload.reasons, 'reasons');
  const aiAnalysis = normalizeAIAnalysis(payload.aiAnalysis);

  try {
    return await withTransactionIfSupported(async (session) => {
      await loadCohort(payload.cohort, session);
      await validateMembershipPair(
        payload.cohort,
        payload.menteeMembership,
        payload.mentorMembership,
        session,
      );
      let approvedQuery = MatchRecommendation.exists({
        cohort: payload.cohort,
        menteeMembership: payload.menteeMembership,
        reviewStatus: 'APPROVED',
      });
      if (session) approvedQuery = approvedQuery.session(session);
      if (await approvedQuery) {
        throw new ApiError(409, 'This mentee already has an approved recommendation in the cohort.');
      }

      const [recommendation] = await MatchRecommendation.create([{
        cohort: payload.cohort,
        menteeMembership: payload.menteeMembership,
        mentorMembership: payload.mentorMembership,
        matchingRun,
        compatibilityScore,
        scoreBreakdown,
        sharedInterests,
        developmentOpportunities,
        reasons,
        aiAnalysis,
        reviewStatus: 'PENDING',
      }], sessionOptions(session));
      return toRecommendation(recommendation);
    });
  } catch (error) {
    mapDuplicateKey(
      error,
      'A recommendation for this pairing and matching run already exists, or this mentee already has an approved recommendation.',
    );
  }
}

export async function listRecommendationsForCohort(cohortId, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  await loadCohort(cohortId);
  const filter = { cohort: cohortId };
  if (query.reviewStatus) {
    if (!MATCH_RECOMMENDATION_REVIEW_STATUSES.includes(query.reviewStatus)) {
      throw new ApiError(400, 'Invalid recommendation review status filter.');
    }
    filter.reviewStatus = query.reviewStatus;
  }
  const [recommendations, total] = await Promise.all([
    MatchRecommendation.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate({ path: 'menteeMembership', populate: { path: 'user', select: 'firstName lastName email' } })
      .populate({ path: 'mentorMembership', populate: { path: 'user', select: 'firstName lastName email' } })
      .lean(),
    MatchRecommendation.countDocuments(filter),
  ]);
  return {
    recommendations: recommendations.map(toRecommendation),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
  };
}

export async function getRecommendation(cohortId, recommendationId) {
  await loadCohort(cohortId);
  requireValidId(recommendationId, 'recommendation ID');
  const recommendation = await MatchRecommendation.findOne({ _id: recommendationId, cohort: cohortId })
    .populate({ path: 'menteeMembership', populate: { path: 'user', select: 'firstName lastName email' } })
    .populate({ path: 'mentorMembership', populate: { path: 'user', select: 'firstName lastName email' } })
    .lean();
  if (!recommendation) throw new ApiError(404, 'Match recommendation not found.');
  return toRecommendation(recommendation);
}

async function writeReviewAudit({ actorId, action, cohortId, recommendationId, previousStatus, newStatus, reason, changes, session }) {
  await logAdminAction({
    actor: actorId,
    action,
    entityType: 'MATCH_RECOMMENDATION',
    entityId: recommendationId,
    metadata: {
      cohortId: String(cohortId),
      recommendationId: String(recommendationId),
      previousStatus,
      newStatus,
      reason,
      ...(changes ? { adjustment: changes } : {}),
    },
    required: true,
    session,
  });
}

function previousReviewState(recommendation) {
  return {
    reviewStatus: recommendation.reviewStatus,
    reviewedBy: recommendation.reviewedBy,
    reviewedAt: recommendation.reviewedAt,
    rejectionReason: recommendation.rejectionReason,
    menteeMembership: recommendation.menteeMembership,
    mentorMembership: recommendation.mentorMembership,
    compatibilityScore: recommendation.compatibilityScore,
    scoreBreakdown: { ...(recommendation.scoreBreakdown || {}) },
    sharedInterests: [...(recommendation.sharedInterests || [])],
    developmentOpportunities: [...(recommendation.developmentOpportunities || [])],
    reasons: [...(recommendation.reasons || [])],
    aiAnalysis: recommendation.aiAnalysis?.toObject
      ? recommendation.aiAnalysis.toObject()
      : recommendation.aiAnalysis || {},
    adjustmentHistory: recommendation.adjustmentHistory.map((entry) => (
      typeof entry.toObject === 'function' ? entry.toObject() : entry
    )),
  };
}

async function updateRecommendationReviewStatus(actorId, cohortId, recommendationId, nextStatus, payload = {}) {
  if (!['APPROVED', 'REJECTED', 'ADJUSTED'].includes(nextStatus)) {
    throw new ApiError(400, 'Invalid recommendation review status transition.');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ApiError(400, 'Review data must be an object.');
  }

  const reason = nextStatus === 'APPROVED'
    ? ''
    : normalizeText(payload.reason, 'reason', { required: true, maxLength: 1000 });
  let changes;
  if (nextStatus === 'ADJUSTED') {
    const allowedFields = new Set([
      'reason',
      'menteeMembership',
      'mentorMembership',
      'compatibilityScore',
      'scoreBreakdown',
      'sharedInterests',
      'developmentOpportunities',
      'reasons',
    ]);
    const unsupported = Object.keys(payload).filter((field) => !allowedFields.has(field));
    if (unsupported.length) throw new ApiError(400, `Unsupported adjustment fields: ${unsupported.join(', ')}.`);
    const changeFields = Object.keys(payload).filter((field) => field !== 'reason');
    if (!changeFields.length) throw new ApiError(400, 'Provide at least one recommendation field to adjust.');
    changes = {};
    for (const field of changeFields) {
      if (field === 'menteeMembership' || field === 'mentorMembership') {
        requireValidId(payload[field], `${field} ID`);
        changes[field] = payload[field];
      } else if (field === 'compatibilityScore') {
        changes[field] = normalizeScore(payload[field]);
      } else if (field === 'scoreBreakdown') {
        changes[field] = normalizeScoreBreakdown(payload[field]);
      } else {
        changes[field] = normalizeTextArray(
          payload[field],
          field,
          field === 'sharedInterests' ? { maxItemLength: 300 } : undefined,
        );
      }
    }
  } else {
    const allowedFields = nextStatus === 'REJECTED' ? new Set(['reason']) : new Set();
    const unsupported = Object.keys(payload).filter((field) => !allowedFields.has(field));
    if (unsupported.length) throw new ApiError(400, `Unsupported review fields: ${unsupported.join(', ')}.`);
  }

  try {
    return await withTransactionIfSupported(async (session) => {
      await requireActiveAdmin(actorId, session);
      await loadCohort(cohortId, session);
      const recommendation = await loadRecommendation(cohortId, recommendationId, session);
      if (nextStatus === 'APPROVED' && recommendation.reviewStatus === 'APPROVED') {
        const pairing = await establishCohortPairing(actorId, recommendation, session);
        await logAdminAction({
          actor: actorId,
          action: 'COHORT_PAIRING_APPROVAL_IDEMPOTENT',
          entityType: 'MATCH_RECOMMENDATION',
          entityId: recommendation._id,
          metadata: {
            cohortId: String(cohortId),
            recommendationId: String(recommendation._id),
            relationshipId: pairing.relationship.id,
          },
          required: true,
          session,
        });
        return {
          ...toRecommendation(recommendation),
          relationship: pairing.relationship,
          idempotent: true,
        };
      }
      if (!REVIEWABLE_STATUSES.includes(recommendation.reviewStatus)) {
        throw new ApiError(409, `A ${recommendation.reviewStatus.toLowerCase()} recommendation cannot be reviewed again.`);
      }
      if (!REVIEW_TRANSITIONS[recommendation.reviewStatus]?.includes(nextStatus)) {
        throw new ApiError(409, `Cannot transition a recommendation from ${recommendation.reviewStatus} to ${nextStatus}.`);
      }
      if (nextStatus === 'APPROVED') {
        await validateMembershipPair(
          cohortId,
          recommendation.menteeMembership,
          recommendation.mentorMembership,
          session,
        );
        let approvedQuery = MatchRecommendation.exists({
          _id: { $ne: recommendation._id },
          cohort: cohortId,
          menteeMembership: recommendation.menteeMembership,
          reviewStatus: 'APPROVED',
        });
        if (session) approvedQuery = approvedQuery.session(session);
        if (await approvedQuery) {
          throw new ApiError(409, 'This mentee already has an approved recommendation in the cohort.');
        }
      }
      if (nextStatus === 'ADJUSTED') {
        if (
          recommendation.reviewStatus === 'APPROVED' &&
          changes.menteeMembership &&
          String(changes.menteeMembership) !== String(recommendation.menteeMembership)
        ) {
          throw new ApiError(400, 'An approved cohort pairing can only be reassigned to another mentor.');
        }
        const menteeMembership = changes.menteeMembership || recommendation.menteeMembership;
        const mentorMembership = changes.mentorMembership || recommendation.mentorMembership;
        await validateMembershipPair(cohortId, menteeMembership, mentorMembership, session);
      }

      const previousStatus = recommendation.reviewStatus;
      const previousState = previousReviewState(recommendation);
      const previousContent = snapshotRecommendation(recommendation);
      const reviewedAt = new Date();
      recommendation.reviewStatus = nextStatus;
      recommendation.reviewedBy = actorId;
      recommendation.reviewedAt = reviewedAt;
      if (nextStatus === 'REJECTED') recommendation.rejectionReason = reason;
      if (nextStatus === 'ADJUSTED') {
        Object.assign(recommendation, changes);
        const mentorChanged = changes.mentorMembership &&
          String(changes.mentorMembership) !== String(previousState.mentorMembership);
        if (
          mentorChanged &&
          ['AI_ANALYSIS_SUCCEEDED', 'AI_ANALYSIS_FAILED'].includes(recommendation.aiAnalysis?.status)
        ) {
          recommendation.aiAnalysis.status = 'STALE';
          recommendation.aiAnalysis.staleReason = 'MENTOR_CHANGED_AFTER_AI_ANALYSIS';
        }
        recommendation.adjustmentHistory.push({
          reviewedBy: actorId,
          reviewedAt,
          reason,
          previous: previousContent,
          changes: Object.fromEntries(Object.entries(changes).map(([field, value]) => [
            field,
            field === 'menteeMembership' || field === 'mentorMembership' ? String(value) : value,
          ])),
        });
      }

      let saved = false;
      let pairingOutcome;
      try {
        await recommendation.save(sessionOptions(session));
        saved = true;
        if (nextStatus === 'APPROVED') {
          pairingOutcome = await establishCohortPairing(actorId, recommendation, session);
        }
        await writeReviewAudit({
          actorId,
          action: REVIEW_ACTIONS[nextStatus],
          cohortId,
          recommendationId: recommendation._id,
          previousStatus,
          newStatus: nextStatus,
          reason,
          changes,
          session,
        });
        return nextStatus === 'APPROVED'
          ? {
            ...toRecommendation(recommendation),
            relationship: pairingOutcome.relationship,
            pairingCreated: pairingOutcome.created,
            pairingReassigned: pairingOutcome.reassigned,
          }
          : toRecommendation(recommendation);
      } catch (error) {
        if (!session && saved) {
          if (pairingOutcome) {
            await rollbackCohortPairing(
              actorId,
              pairingOutcome,
              recommendation._id,
              cohortId,
            );
          }
          const rollback = await MatchRecommendation.updateOne(
            {
              _id: recommendation._id,
              reviewStatus: nextStatus,
              reviewedBy: actorId,
              updatedAt: recommendation.updatedAt,
            },
            { $set: previousState },
          );
          if (rollback.matchedCount !== 1) {
            throw new Error('Recommendation review failed and could not be rolled back.', { cause: error });
          }
        }
        throw error;
      }
    });
  } catch (error) {
    mapDuplicateKey(error, 'This mentee already has an approved recommendation in the cohort.');
  }
}

export async function approveRecommendation(actorId, cohortId, recommendationId) {
  try {
    return await updateRecommendationReviewStatus(actorId, cohortId, recommendationId, 'APPROVED');
  } catch (error) {
    if (
      error.statusCode === 409 &&
      mongoose.isValidObjectId(actorId) &&
      mongoose.isValidObjectId(cohortId) &&
      mongoose.isValidObjectId(recommendationId)
    ) {
      await logAdminAction({
        actor: actorId,
        action: 'COHORT_PAIRING_APPROVAL_REJECTED',
        entityType: 'MATCH_RECOMMENDATION',
        entityId: recommendationId,
        metadata: {
          cohortId: String(cohortId),
          recommendationId: String(recommendationId),
          reason: error.message,
        },
        required: true,
      });
    }
    throw error;
  }
}

export async function rejectRecommendation(actorId, cohortId, recommendationId, payload) {
  return updateRecommendationReviewStatus(actorId, cohortId, recommendationId, 'REJECTED', payload);
}

export async function adjustRecommendation(actorId, cohortId, recommendationId, payload) {
  return updateRecommendationReviewStatus(actorId, cohortId, recommendationId, 'ADJUSTED', payload);
}

export { updateRecommendationReviewStatus };
