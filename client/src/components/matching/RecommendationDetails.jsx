import {
  AdminStatusBadge,
  formatAdminDate,
} from '../admin/AdminUI.jsx';

function displayName(user, fallback) {
  return [user?.firstName, user?.lastName].filter(Boolean).join(' ') || fallback;
}

function ListSection({ title, items, emptyText = 'No information provided.' }) {
  return (
    <section className="admin-detail-section">
      <h3>{title}</h3>
      {items?.length ? (
        <ul className="matching-detail-list">
          {items.map((item, index) => <li key={`${title}-${index}`}>{item}</li>)}
        </ul>
      ) : <p className="admin-detail-copy">{emptyText}</p>}
    </section>
  );
}

function confidenceLevel(confidence) {
  if (!Number.isFinite(confidence)) return '';
  if (confidence >= 80) return 'High';
  if (confidence >= 60) return 'Moderate';
  return 'Low';
}

function AIAnalysisSection({
  analysis = {},
  reviewStatus,
  reanalyzing,
  reanalysisError,
  reanalysisSuccess,
  actionsBusy,
  onReanalyze,
}) {
  const status = analysis.status;
  const successful = status === 'AI_ANALYSIS_SUCCEEDED';
  const stale = status === 'STALE';
  const historical = successful || stale;
  const canReanalyze = stale && ['PENDING', 'ADJUSTED'].includes(reviewStatus);

  return (
    <section className="admin-detail-section matching-ai-analysis" aria-labelledby="matching-ai-title">
      <div className="matching-ai-heading">
        <div>
          <h3 id="matching-ai-title">AI Match Analysis</h3>
          <p>AI-assisted recommendation. Final mentor assignment remains subject to administrator approval and platform matching rules.</p>
        </div>
        {historical && (
          <span className={`matching-ai-state${stale ? ' is-stale' : ''}`}>
            {stale ? 'Historical analysis' : 'AI analysis'}
          </span>
        )}
      </div>

      {stale && (
        <div className="matching-ai-warning" role="status">
          <strong>AI analysis is outdated</strong>
          <p>The proposed mentor changed after this AI analysis was generated.</p>
        </div>
      )}
      {status === 'DETERMINISTIC_ONLY' && (
        <div className="matching-ai-empty" role="status">
          <strong>AI analysis unavailable</strong>
          <p>This recommendation was generated using deterministic matching rules.</p>
        </div>
      )}
      {status === 'AI_ANALYSIS_FAILED' && (
        <div className="matching-ai-empty" role="status">
          <strong>AI analysis unavailable</strong>
          <p>The recommendation is still available using deterministic matching.</p>
        </div>
      )}
      {!status && (
        <div className="matching-ai-empty" role="status">
          <strong>AI analysis not available</strong>
          <p>No AI analysis was provided for this recommendation.</p>
        </div>
      )}
      {reanalysisSuccess && (
        <p className="matching-reanalysis-success" role="status">{reanalysisSuccess}</p>
      )}

      {historical && (
        <div className="matching-ai-content">
          <div className="matching-ai-metrics">
            <div>
              <span>{stale ? 'Historical AI compatibility' : 'AI compatibility'}</span>
                <strong>{Number.isFinite(analysis.compatibilityScore) ? `${analysis.compatibilityScore}%` : 'Not provided'}</strong>
            </div>
            <div>
              <span>Confidence</span>
              <strong>
                {Number.isFinite(analysis.confidence)
                  ? `${analysis.confidence}%${confidenceLevel(analysis.confidence) ? ` · ${confidenceLevel(analysis.confidence)}` : ''}`
                  : 'Not provided'}
              </strong>
            </div>
          </div>
          <section className="matching-ai-reason">
            <h4>{stale ? 'Historical reasoning' : 'Why this match?'}</h4>
            <p>{analysis.reason || 'No AI reasoning was provided.'}</p>
          </section>
          <ListSection title="AI strengths" items={analysis.strengths} />
          <ListSection title="AI shared interests" items={analysis.sharedInterests} />
          <ListSection title="AI development opportunities" items={analysis.developmentOpportunities} />
        </div>
      )}

      {canReanalyze && (
        <div className="matching-reanalyze-area">
          {reanalysisError && <p className="matching-reanalysis-error" role="alert">{reanalysisError}</p>}
          <button
            aria-busy={reanalyzing}
            className="button button-secondary"
            disabled={actionsBusy || reanalyzing}
            onClick={onReanalyze}
            type="button"
          >
            {reanalyzing ? 'Reanalyzing…' : 'Reanalyze Match'}
          </button>
        </div>
      )}
    </section>
  );
}

function ProfileSummary({ title, user, profile, role }) {
  const profileFields = role === 'MENTEE'
    ? [
      ['Career stage', profile?.careerStage],
      ['Field of study', profile?.fieldOfStudy],
      ['Skills', profile?.skills],
      ['Industries', profile?.industries],
      ['Interests', profile?.interests],
      ['Career goals', profile?.careerGoals],
      ['Mentorship goals', profile?.mentorshipGoals],
    ]
    : [
      ['Role', [profile?.jobTitle, profile?.company].filter(Boolean).join(' · ')],
      ['Industry', profile?.industry],
      ['Experience', profile?.yearsOfExperience ? `${profile.yearsOfExperience} years` : ''],
      ['Expertise', profile?.expertise],
      ['Skills', profile?.skills],
      ['Specialisations', profile?.specialisations],
      ['Experience areas', profile?.experienceAreas],
      ['Mentorship areas', profile?.mentorshipAreas],
    ];

  return (
    <section className="matching-person-panel">
      <h3>{title}</h3>
      <strong>{displayName(user, role === 'MENTEE' ? 'Mentee' : 'Mentor')}</strong>
      <small>{user?.email || 'Email unavailable'}</small>
      {profile && (
        <dl className="matching-profile-fields">
          {profileFields.filter(([, value]) => (
            Array.isArray(value) ? value.length : Boolean(value)
          )).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{Array.isArray(value) ? value.join(', ') : value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function adjustmentLabels(changes = {}) {
  const labels = {
    menteeMembership: 'Mentee changed',
    mentorMembership: 'Mentor changed',
    compatibilityScore: 'Compatibility score changed',
    scoreBreakdown: 'Score breakdown changed',
    sharedInterests: 'Shared interests changed',
    developmentOpportunities: 'Development opportunities changed',
    reasons: 'Recommendation reasons changed',
  };
  return Object.keys(changes).map((field) => labels[field] || 'Recommendation updated');
}

export default function RecommendationDetails({
  recommendation,
  profiles,
  profilesLoading,
  profilesError,
  reanalyzing,
  reanalysisError,
  reanalysisSuccess,
  actionsBusy,
  onReanalyze,
}) {
  const mentee = recommendation.menteeMembership?.user;
  const mentor = recommendation.mentorMembership?.user;
  const approved = recommendation.reviewStatus === 'APPROVED';
  const analysis = recommendation.aiAnalysis || {};
  const deterministicScore = analysis.deterministicScoreBeforeAI ??
    recommendation.scoreBreakdown?.deterministic;
  const activeAiScore = analysis.status === 'AI_ANALYSIS_SUCCEEDED'
    ? analysis.compatibilityScore
    : null;

  return (
    <div className="matching-details">
      <div className="matching-review-state">
        <AdminStatusBadge status={recommendation.reviewStatus} />
        {approved && (
          <span className="matching-approved-label">Recommendation approved</span>
        )}
      </div>

      {approved && (
        <section className="matching-fixed-pairing" aria-label="Fixed cohort pairing">
          <strong>Fixed pairing</strong>
          <span>{displayName(mentee, 'Mentee')} → {displayName(mentor, 'Mentor')}</span>
          <small>
            {recommendation.relationship?.status === 'ACTIVE'
              ? 'Cohort assignment active'
              : 'Approved and fixed for this cohort'}
          </small>
        </section>
      )}

      <div className="matching-people-grid">
        <ProfileSummary
          title="Mentee"
          user={mentee}
          profile={profiles?.mentee?.profile}
          role="MENTEE"
        />
        <ProfileSummary
          title="Recommended mentor"
          user={mentor}
          profile={profiles?.mentor}
          role="MENTOR"
        />
      </div>
      {profilesLoading && <p className="matching-profile-note">Loading profile details…</p>}
      {profilesError && <p className="matching-profile-note" role="status">{profilesError}</p>}

      <section className="admin-detail-section">
        <h3>Overall Match</h3>
        <p className="matching-detail-score">{recommendation.compatibilityScore}%</p>
        <p className="matching-score-caption">Persisted final compatibility score</p>
        <dl className="matching-score-breakdown matching-score-components">
          <div>
            <dt>Deterministic match{analysis.status === 'STALE' ? ' (original)' : ''}</dt>
            <dd>{Number.isFinite(deterministicScore) ? `${deterministicScore}%` : 'Not provided'}</dd>
          </div>
          <div>
            <dt>AI compatibility</dt>
            <dd>
                {Number.isFinite(activeAiScore)
                ? `${activeAiScore}%`
                : analysis.status === 'STALE' && Number.isFinite(analysis.compatibilityScore)
                  ? `Historical: ${analysis.compatibilityScore}%`
                  : 'Unavailable'}
            </dd>
          </div>
        </dl>
        {Object.keys(recommendation.scoreBreakdown || {}).length ? (
          <dl className="matching-score-breakdown">
            {Object.entries(recommendation.scoreBreakdown)
              .filter(([label]) => !['deterministic', 'ai'].includes(label.toLowerCase()))
              .map(([label, score]) => (
              <div key={label}>
                <dt>{label.replaceAll('_', ' ')}</dt>
                <dd>{score}</dd>
              </div>
              ))}
          </dl>
        ) : <p className="admin-detail-copy">No score breakdown provided.</p>}
      </section>

      <AIAnalysisSection
        actionsBusy={actionsBusy}
        analysis={analysis}
        onReanalyze={onReanalyze}
        reanalysisError={reanalysisError}
        reanalyzing={reanalyzing}
        reanalysisSuccess={reanalysisSuccess}
        reviewStatus={recommendation.reviewStatus}
      />

      <ListSection title="Shared interests" items={recommendation.sharedInterests} />
      <ListSection title="Development opportunities" items={recommendation.developmentOpportunities} />
      <ListSection title="Matching reasons" items={recommendation.reasons} />

      <section className="admin-detail-section">
        <h3>Review history</h3>
        <dl className="admin-detail-grid">
          <div><dt>Status</dt><dd><AdminStatusBadge status={recommendation.reviewStatus} /></dd></div>
          <div><dt>Reviewed</dt><dd>{formatAdminDate(recommendation.reviewedAt, true)}</dd></div>
          <div><dt>Recommendation date</dt><dd>{formatAdminDate(recommendation.createdAt, true)}</dd></div>
          <div><dt>Matching run</dt><dd>{recommendation.matchingRun || '—'}</dd></div>
        </dl>
        {recommendation.rejectionReason && (
          <p className="matching-rejection-reason">
            <strong>Rejection reason:</strong> {recommendation.rejectionReason}
          </p>
        )}
        {recommendation.adjustmentHistory?.length > 0 && (
          <details className="matching-history-details">
            <summary>Adjustment history ({recommendation.adjustmentHistory.length})</summary>
            <ol className="matching-adjustment-history">
              {recommendation.adjustmentHistory.map((entry, index) => (
                <li key={`${entry.reviewedAt || 'adjustment'}-${index}`}>
                  <strong>{formatAdminDate(entry.reviewedAt, true)}</strong>
                  <p>{entry.reason}</p>
                  {adjustmentLabels(entry.changes).length > 0 && (
                    <small>{adjustmentLabels(entry.changes).join(' · ')}</small>
                  )}
                  {entry.previous?.aiAnalysis?.status && (
                    <small>Previous AI analysis: {entry.previous.aiAnalysis.status.replaceAll('_', ' ').toLowerCase()}</small>
                  )}
                </li>
              ))}
            </ol>
          </details>
        )}
      </section>
    </div>
  );
}
