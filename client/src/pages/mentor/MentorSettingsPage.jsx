import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import './MentorSettingsPage.css';

function formatRole(role) {
  if (!role) return '—';
  return String(role)
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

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
    <div className="mentor-settings-info-row">
      <dt>{label}</dt>
      <dd>{value || '—'}</dd>
    </div>
  );
}

export default function MentorSettingsPage() {
  const { user, loading } = useAuth();

  const fullName = `${user?.firstName || ''} ${user?.lastName || ''}`.trim();

  return (
    <section className="mentor-dashboard mentor-settings-page">
      <header className="mentor-dashboard-welcome mentor-settings-header">
        <div>
          <span className="eyebrow">MENTOR ACCOUNT</span>
          <h1>Settings</h1>
          <p>View your mentor account information and manage your mentoring profile.</p>
        </div>
        <Link className="button button-primary" to="/mentor/profile">
          Manage Mentor Profile
        </Link>
      </header>

      <section className="mentor-dashboard-card mentor-settings-card" aria-labelledby="mentor-account-info-heading">
        <header className="mentor-dashboard-section-heading mentor-settings-section-heading">
          <div>
            <span className="eyebrow">Account information</span>
            <h2 id="mentor-account-info-heading">Your account</h2>
          </div>
        </header>

        {loading ? (
          <p className="mentor-dashboard-state" role="status">Loading your account information…</p>
        ) : (
          <dl className="mentor-settings-info-list">
            <InfoRow label="First name" value={user?.firstName} />
            <InfoRow label="Last name" value={user?.lastName} />
            <InfoRow label="Email" value={user?.email} />
            <InfoRow label="Role" value={formatRole(user?.role)} />
            <InfoRow
              label="Account status"
              value={user ? (user.isActive ? 'Active' : 'Inactive') : '—'}
            />
            <InfoRow label="Member since" value={formatMemberSince(user?.createdAt)} />
          </dl>
        )}

        {!loading && !user ? (
          <p className="mentor-dashboard-empty mentor-settings-empty">Account information is unavailable right now.</p>
        ) : null}

        {!loading && user ? (
          <p className="mentor-settings-note">
            Signed in as <strong>{fullName || user.email || 'Mentor'}</strong>. To update your mentoring details, use your mentor profile.
          </p>
        ) : null}
      </section>

      <section className="mentor-dashboard-card mentor-settings-card mentor-settings-profile-card" aria-labelledby="mentor-profile-settings-heading">
        <header className="mentor-dashboard-section-heading mentor-settings-section-heading">
          <div>
            <span className="eyebrow">Mentor profile</span>
            <h2 id="mentor-profile-settings-heading">Profile & mentoring details</h2>
          </div>
        </header>
        <p className="mentor-settings-description">
          Your mentor profile contains your mentoring information and preferences used across the academy. Manage it from the existing profile page.
        </p>
        <div className="mentor-settings-actions">
          <Link className="button button-primary" to="/mentor/profile">
            Manage Mentor Profile
          </Link>
          <Link className="mentor-dashboard-text-link" to="/mentor/profile">
            Open profile <span aria-hidden="true">→</span>
          </Link>
        </div>
      </section>
    </section>
  );
}
