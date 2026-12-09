import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import './MenteeSettingsPage.css';

function formatMemberSince(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function InfoRow({ label, value }) {
  return (
    <div className="mentee-settings-info-row">
      <dt>{label}</dt>
      <dd>{value || '—'}</dd>
    </div>
  );
}

export default function MenteeSettingsPage() {
  const { user, loading } = useAuth();
  const fullName = `${user?.firstName || ''} ${user?.lastName || ''}`.trim();

  return (
    <section className="mentee-dashboard mentee-settings-page">
      <header className="mentee-dashboard-welcome mentee-settings-header">
        <div>
          <span className="eyebrow">MENTEE ACCOUNT</span>
          <h1>Settings</h1>
          <p>Review your account information and manage your profile and mentorship preferences.</p>
        </div>
        <Link className="button button-primary" to="/mentee/profile">
          Manage Profile
        </Link>
      </header>

      <section className="mentee-dashboard-card mentee-settings-card" aria-labelledby="mentee-account-info-heading">
        <header className="mentee-dashboard-section-heading mentee-settings-section-heading">
          <div>
            <span className="eyebrow">Account information</span>
            <h2 id="mentee-account-info-heading">Your account</h2>
          </div>
        </header>

        {loading ? (
          <p className="mentee-dashboard-loading" role="status">Loading your account information…</p>
        ) : user ? (
          <>
            <dl className="mentee-settings-info-list">
              <InfoRow label="First name" value={user.firstName} />
              <InfoRow label="Last name" value={user.lastName} />
              <InfoRow label="Email" value={user.email} />
              <InfoRow label="Role" value="Mentee" />
              <InfoRow label="Account status" value={user.isActive ? 'Active' : 'Inactive'} />
              <InfoRow label="Member since" value={formatMemberSince(user.createdAt)} />
            </dl>
            <p className="mentee-settings-note">
              Signed in as <strong>{fullName || user.email || 'Mentee'}</strong>.
            </p>
          </>
        ) : (
          <p className="mentee-dashboard-empty">Account information is unavailable right now.</p>
        )}
      </section>

      <section className="mentee-dashboard-card mentee-settings-card" aria-labelledby="mentee-profile-settings-heading">
        <header className="mentee-dashboard-section-heading mentee-settings-section-heading">
          <div>
            <span className="eyebrow">Mentee profile</span>
            <h2 id="mentee-profile-settings-heading">Profile & mentorship preferences</h2>
          </div>
        </header>
        <p className="mentee-settings-description">
          Your profile includes your background, goals, interests, and mentor preferences used to personalize your mentorship experience.
        </p>
        <Link className="text-link" to="/mentee/profile">
          Update your profile <span aria-hidden="true">→</span>
        </Link>
      </section>
    </section>
  );
}
