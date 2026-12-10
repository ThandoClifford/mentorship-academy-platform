import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';

export default function AdminSignupPage({ additional = false }) {
  const { registerAdmin, registerAdditionalAdmin } = useAuth();
  const submitRegistration = additional ? registerAdditionalAdmin : registerAdmin;
  const navigate = useNavigate();
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    invitationCode: '',
  });
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  function updateField(event) {
    const { name, value } = event.target;
    setForm((current) => ({ ...current, [name]: value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');

    if (
      form.password.length < 8 ||
      new TextEncoder().encode(form.password).length > 72
    ) {
      setError('Password must be at least 8 characters and no more than 72 bytes.');
      return;
    }

    setIsSubmitting(true);
    try {
      await submitRegistration({
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        email: form.email.trim(),
        password: form.password,
        invitationCode: form.invitationCode,
      });
      navigate('/admin', { replace: true });
    } catch (requestError) {
      setError(
        requestError.response?.data?.message ||
          'We could not register the administrator. Please try again.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="auth-page">
      <div className="auth-card">
        <span className="eyebrow">
          {additional ? 'Additional administrator access' : 'Administrator access'}
        </span>
        <h1>
          {additional
            ? 'Register an additional administrator'
            : 'Create the administrator account'}
        </h1>
        <p className="auth-intro">
          {additional
            ? 'An existing administrator must be registered. This invitation can be used once.'
            : 'Registration requires a one-time invitation. The invitation cannot be reused.'}
        </p>
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <form className="auth-form" onSubmit={handleSubmit}>
          <div className="auth-name-fields">
            <div className="auth-field">
              <label htmlFor="admin-signup-first-name">First name</label>
              <input
                autoComplete="given-name"
                id="admin-signup-first-name"
                name="firstName"
                value={form.firstName}
                onChange={updateField}
                maxLength={80}
                required
              />
            </div>
            <div className="auth-field">
              <label htmlFor="admin-signup-last-name">Last name</label>
              <input
                autoComplete="family-name"
                id="admin-signup-last-name"
                name="lastName"
                value={form.lastName}
                onChange={updateField}
                maxLength={80}
                required
              />
            </div>
          </div>
          <label htmlFor="admin-signup-email">Email address</label>
          <input
            autoComplete="email"
            id="admin-signup-email"
            name="email"
            type="email"
            value={form.email}
            onChange={updateField}
            maxLength={254}
            required
          />
          <label htmlFor="admin-signup-password">Password</label>
          <input
            autoComplete="new-password"
            id="admin-signup-password"
            name="password"
            type="password"
            value={form.password}
            onChange={updateField}
            minLength={8}
            required
          />
          <label htmlFor="admin-signup-invitation">Invitation code</label>
          <input
            autoComplete="off"
            id="admin-signup-invitation"
            name="invitationCode"
            type="password"
            value={form.invitationCode}
            onChange={updateField}
            maxLength={256}
            required
          />
          <button
            className="button button-primary auth-submit"
            type="submit"
            disabled={isSubmitting}
          >
            {isSubmitting
              ? 'Creating administrator…'
              : additional
                ? 'Register additional administrator'
                : 'Create administrator'}
          </button>
        </form>
        <p className="auth-switch">
          {additional ? (
            <Link to="/admin-signup">Initial administrator signup</Link>
          ) : (
            <Link to="/admin-signup/additional">Additional administrator signup</Link>
          )}
        </p>
        <p className="auth-switch">
          <Link to="/login">Return to log in</Link>
        </p>
      </div>
    </section>
  );
}
