import React, { useEffect, useState } from 'react';
import { api, imageUrl } from './api.js';

const sections = [
  ['dashboard', 'Overview'],
  ['profile', 'My profile'],
  ['notifications', 'Notifications'],
  ['support', 'Contact support'],
  ['activity', 'Activity history'],
  ['settings', 'Account settings']
];

function Field({ label, ...props }) {
  return <label className="field">{label}<input {...props} /></label>;
}

function AuthScreen({ initialResetToken, initialError, onAuthenticated }) {
  const [mode, setMode] = useState(initialResetToken ? 'reset' : 'login');
  const [accountType, setAccountType] = useState('user');
  const [resetToken, setResetToken] = useState(initialResetToken || '');
  const [form, setForm] = useState({ name: '', email: '', password: '', confirmPassword: '', setupCode: '' });
  const [message, setMessage] = useState('');
  const [error, setError] = useState(initialError || '');
  const [busy, setBusy] = useState(false);

  function update(event) {
    setForm({ ...form, [event.target.name]: event.target.value });
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (mode === 'login' || mode === 'register') {
        const endpoint = mode === 'register' && accountType === 'owner'
          ? '/api/auth/owner/register'
          : `/api/auth/${mode}`;
        const expectedRole = accountType === 'owner' ? 'admin' : 'user';
        const result = await api(endpoint, {
          method: 'POST',
          body: JSON.stringify(form)
        });
        if (mode === 'login' && result.user.role !== expectedRole) {
          throw new Error(accountType === 'owner'
            ? 'This is a user account. Choose User sign-in instead.'
            : 'This is an owner account. Choose Owner / Admin sign-in instead.');
        }
        localStorage.setItem('usersphere_token', result.token);
        onAuthenticated(result.user);
      } else if (mode === 'forgot') {
        const result = await api('/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email: form.email })
        });
        setMessage(result.message);
      } else {
        if (form.password !== form.confirmPassword) throw new Error('Passwords do not match.');
        const result = await api('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ token: resetToken, password: form.password })
        });
        setMessage(result.message);
        setForm({ ...form, password: '', confirmPassword: '' });
        setMode('login');
        setResetToken('');
        window.history.replaceState({}, '', window.location.pathname);
      }
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  const title = mode === 'login'
    ? accountType === 'owner' ? 'Owner / Admin sign in' : 'Welcome back'
    : mode === 'register'
      ? accountType === 'owner' ? 'Create owner account' : 'Create your account'
      : { forgot: 'Reset your password', reset: 'Choose a new password' }[mode];

  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="brand-mark">U</div>
        <p className="eyebrow">USERSPHERE</p>
        {mode !== 'reset' && (
          <div className="account-type-switch" role="group" aria-label="Account type">
            <button type="button" className={accountType === 'user' ? 'selected' : ''} aria-pressed={accountType === 'user'} onClick={() => { setAccountType('user'); setError(''); setMessage(''); }}>User</button>
            <button type="button" className={accountType === 'owner' ? 'selected' : ''} aria-pressed={accountType === 'owner'} onClick={() => { setAccountType('owner'); setError(''); setMessage(''); }}>Owner / Admin</button>
          </div>
        )}
        <h1>{title}</h1>
        <p className="muted">{mode === 'forgot' ? 'Enter the email address for the account. We’ll send a secure reset link if it exists.' : mode === 'register' && accountType === 'owner' ? 'Owner accounts have administration access and require the private setup code.' : 'Your account, activity, and support in one place.'}</p>
        {error && <div className="alert error" role="alert">{error}</div>}
        {message && <div className="alert success" role="status">{message}</div>}
        <form onSubmit={submit} className="form-stack">
          {mode === 'register' && <Field label="Full name" name="name" autoComplete="name" value={form.name} onChange={update} required maxLength={100} />}
          {mode === 'register' && accountType === 'owner' && <Field label="Private owner setup code" name="setupCode" type="password" autoComplete="off" value={form.setupCode} onChange={update} required />}
          {(mode !== 'reset') && <Field label="Email address" name="email" type="email" autoComplete="email" value={form.email} onChange={update} required maxLength={254} />}
          {mode === 'reset' && <Field label="Reset token" value={resetToken} onChange={(event) => setResetToken(event.target.value)} required />}
          {(mode === 'login' || mode === 'register' || mode === 'reset') && (
            <Field label={mode === 'reset' ? 'New password' : 'Password'} name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={form.password} onChange={update} required minLength={10} maxLength={72} />
          )}
          {mode === 'reset' && <Field label="Confirm new password" name="confirmPassword" type="password" autoComplete="new-password" value={form.confirmPassword} onChange={update} required minLength={10} maxLength={72} />}
          <button className="button primary wide" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : mode === 'register' ? accountType === 'owner' ? 'Create owner account' : 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Update password'}</button>
        </form>
        <div className="auth-links">
          {mode === 'login' && <><button onClick={() => setMode('forgot')}>Forgot password?</button><span>·</span><button onClick={() => setMode('register')}>{accountType === 'owner' ? 'Owner registration' : 'Create an account'}</button></>}
          {mode !== 'login' && <button onClick={() => { setMode('login'); setError(''); setMessage(''); }}>Back to sign in</button>}
        </div>
        {mode === 'register' && accountType === 'owner' && <p className="hint">The setup code is configured privately as OWNER_REGISTRATION_CODE in backend/.env. Never share it publicly.</p>}
        {mode === 'register' && <p className="hint">Use at least 10 characters, including a letter and a number.</p>}
      </section>
    </main>
  );
}

export default function App() {
  const resetFromUrl = new URLSearchParams(window.location.search).get('resetToken') || '';
  const [token, setToken] = useState(localStorage.getItem('usersphere_token'));
  const [user, setUser] = useState(null);
  const [page, setPage] = useState('dashboard');
  const [data, setData] = useState({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    if (!token) {
      setLoading(false);
      return () => { active = false; };
    }
    api('/api/auth/me')
      .then((result) => { if (active) setUser(result.user); })
      .catch((requestError) => {
        if (active) {
          setError(requestError.message);
          if (requestError.status === 401) {
            localStorage.removeItem('usersphere_token');
            setToken(null);
            setUser(null);
          }
        }
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoading(true);
    setError('');
    const requests = {
      dashboard: () => api('/api/dashboard'),
      profile: () => api('/api/profile'),
      notifications: () => api('/api/notifications'),
      support: () => api('/api/support'),
      activity: () => api('/api/activities'),
      settings: () => api('/api/settings'),
      admin: () => api('/api/admin/support')
    };
    (requests[page] || requests.dashboard)()
      .then((result) => { if (active) setData(result); })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, user]);

  function authenticated(nextUser) {
    setToken(localStorage.getItem('usersphere_token'));
    setUser(nextUser);
    setPage('dashboard');
    setError('');
  }

  async function refresh() {
    const requests = {
      dashboard: '/api/dashboard', profile: '/api/profile', notifications: '/api/notifications',
      support: '/api/support', activity: '/api/activities', settings: '/api/settings', admin: '/api/admin/support'
    };
    const result = await api(requests[page] || '/api/dashboard');
    setData(result);
  }

  async function perform(action, successMessage = 'Changes saved.', shouldRefresh = true) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      if (shouldRefresh) await refresh();
      setNotice(successMessage);
      return true;
    } catch (requestError) {
      setError(requestError.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function signOut() {
    localStorage.removeItem('usersphere_token');
    setToken(null);
    setUser(null);
    setData({});
    setError('');
  }

  if (loading && !user && token) return <div className="full-loading">Loading your account…</div>;
  if (!user) return <AuthScreen initialResetToken={resetFromUrl} initialError={error} onAuthenticated={authenticated} />;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="logo" href="#" onClick={(event) => { event.preventDefault(); setPage('dashboard'); }}><span className="brand-mark small">U</span><span>UserSphere</span></a>
        <div className="side-label">WORKSPACE</div>
        <nav>
          {sections.map(([key, label]) => <button key={key} className={`nav-item ${page === key ? 'selected' : ''}`} onClick={() => { setPage(key); setNotice(''); }}>{label}</button>)}
          {user.role === 'admin' && <button className={`nav-item ${page === 'admin' ? 'selected' : ''}`} onClick={() => setPage('admin')}>Admin requests</button>}
        </nav>
        <div className="side-user">
          <Avatar user={user} />
          <div className="side-user-text"><strong>{user.name}</strong><span>{user.email}</span><span className={`role-badge ${user.role === 'admin' ? 'owner' : ''}`}>{user.role === 'admin' ? 'Owner / Admin' : 'User'}</span></div>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar"><div><p className="eyebrow">YOUR ACCOUNT</p><h1>{[...sections, ['admin', 'Support requests']].find(([key]) => key === page)?.[1]}</h1></div><button className="button subtle" onClick={signOut}>Sign out</button></header>
        <section className="content">
          {error && <div className="alert error" role="alert">{error}</div>}
          {notice && <div className="alert success" role="status">{notice}</div>}
          {loading ? <div className="panel loading">Loading…</div> : page === 'dashboard'
            ? <Dashboard data={data} user={user} navigate={setPage} />
            : page === 'profile'
              ? <Profile data={data} onSave={(payload) => perform(() => api('/api/profile', { method: 'PATCH', body: JSON.stringify(payload) }).then(({ user: updated }) => setUser(updated)), 'Profile updated.')} onImage={(file) => perform(() => { const body = new FormData(); body.append('image', file); return api('/api/profile/image', { method: 'POST', body }).then(({ profileImage }) => setUser({ ...user, profileImage })); }, 'Profile image updated.')} busy={busy} />
              : page === 'notifications'
                ? <Notifications items={data.notifications || []} onRead={(id) => perform(() => api(`/api/notifications/${id}/read`, { method: 'PATCH' }), 'Notification marked as read.')} onDelete={(id) => perform(() => api(`/api/notifications/${id}`, { method: 'DELETE' }), 'Notification deleted.')} busy={busy} />
                : page === 'support'
                  ? <Support data={data} onSubmit={(payload) => perform(() => api('/api/support', { method: 'POST', body: JSON.stringify(payload) }), 'Your request was submitted.')} busy={busy} />
                  : page === 'activity'
                    ? <Activity items={data.activities || []} />
                    : page === 'settings'
                      ? <Settings settings={data.settings} onSave={(payload) => perform(() => api('/api/settings', { method: 'PATCH', body: JSON.stringify(payload) }), 'Preferences saved.')} onDeactivate={(password) => perform(() => api('/api/account/deactivate', { method: 'POST', body: JSON.stringify({ password }) }), 'Account deactivated.', false).then((success) => success && signOut())} onDelete={(password) => perform(() => api('/api/account', { method: 'DELETE', body: JSON.stringify({ password }) }), 'Account deleted.', false).then((success) => success && signOut())} busy={busy} />
                      : <AdminSupport items={data.requests || []} onUpdate={(id, status) => perform(() => api(`/api/admin/support/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }), 'Request updated.')} busy={busy} />}
        </section>
      </main>
    </div>
  );
}

function Avatar({ user }) {
  return user.profileImage
    ? <img className="avatar" src={imageUrl(user.profileImage)} alt="" />
    : <span className="avatar initials">{user.name?.slice(0, 1).toUpperCase() || 'U'}</span>;
}

function Dashboard({ data, user, navigate }) {
  return <>
    <div className="welcome-row"><div><p className="muted">Good to see you again</p><h2>{user.name}</h2><p className="muted">Your account is up to date. Here’s what’s happening.</p></div><Avatar user={user} /></div>
    <div className="stat-grid">
      <Stat label="Account status" value="Active" icon="✓" />
      <Stat label="Unread notifications" value={data.notificationSummary?.unreadNotifications ?? 0} icon="◉" />
      <Stat label="Activities recorded" value={data.activitySummary?.totalActivities ?? 0} icon="↗" />
    </div>
    <div className="two-column">
      <div className="panel"><div className="panel-heading"><h3>Recent notifications</h3><button className="text-button" onClick={() => navigate('notifications')}>View all</button></div>
        {data.notifications?.length ? data.notifications.map((item) => <div className="compact-row" key={item.id}><span className={`status-dot ${item.isRead ? '' : 'unread'}`} /><div><strong>{item.title}</strong><p>{item.body}</p></div></div>) : <Empty text="No notifications yet." />}
      </div>
      <div className="panel"><div className="panel-heading"><h3>Support requests</h3><button className="text-button" onClick={() => navigate('support')}>Contact us</button></div>
        {data.supportRequests?.length ? data.supportRequests.map((item) => <div className="compact-row" key={item.id}><span className={`badge ${item.status}`}>{item.status.replace('_', ' ')}</span><div><strong>{item.subject}</strong><p>{formatDate(item.createdAt)}</p></div></div>) : <Empty text="No support requests." />}
      </div>
    </div>
    <div className="panel"><div className="panel-heading"><h3>Recent activity</h3><button className="text-button" onClick={() => navigate('activity')}>View history</button></div>
      {data.activities?.length ? data.activities.map((item) => <div className="compact-row" key={item.id}><span className="status-dot" /><div><strong>{item.details}</strong><p>{item.type.replaceAll('_', ' ')} · {formatDate(item.createdAt)}</p></div></div>) : <Empty text="No activity has been recorded yet." />}
    </div>
  </>;
}

function Stat({ label, value, icon }) {
  return <div className="stat-card"><span className="stat-icon">{icon}</span><p>{label}</p><strong>{value}</strong></div>;
}

function Profile({ data, onSave, onImage, busy }) {
  const [name, setName] = useState(data.user?.name || '');
  const [phone, setPhone] = useState(data.user?.phone || '');
  useEffect(() => { setName(data.user?.name || ''); setPhone(data.user?.phone || ''); }, [data.user]);
  return <div className="panel form-panel"><h2>Profile details</h2><p className="muted">Your name and contact details are visible only to you.</p>
    <div className="profile-photo"><Avatar user={data.user || { name }} /><label className="button subtle">Change photo<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(event) => event.target.files?.[0] && onImage(event.target.files[0])} /></label><span className="hint">JPEG, PNG, WebP or GIF · up to 3 MB</span></div>
    <form className="form-stack" onSubmit={(event) => { event.preventDefault(); onSave({ name, phone }); }}>
      <Field label="Full name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={100} />
      <Field label="Email address" value={data.user?.email || ''} disabled />
      <Field label="Phone number" type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={30} />
      <button className="button primary" disabled={busy}>Save profile</button>
    </form>
  </div>;
}

function Notifications({ items, onRead, onDelete, busy }) {
  return <div className="panel"><div className="panel-heading"><div><h2>Your notifications</h2><p className="muted">Account updates and messages.</p></div></div>
    {items.length ? items.map((item) => <article className={`notification ${item.isRead ? '' : 'not-read'}`} key={item.id}><div className="notification-content"><div className="panel-heading"><h3>{item.title}</h3><time>{formatDate(item.createdAt)}</time></div><p>{item.body}</p></div><div className="row-actions">{!item.isRead && <button className="text-button" disabled={busy} onClick={() => onRead(item.id)}>Mark read</button>}<button className="text-button danger-text" disabled={busy} onClick={() => onDelete(item.id)}>Delete</button></div></article>) : <Empty text="You're all caught up. No notifications to display." />}
  </div>;
}

function Support({ data, onSubmit, busy }) {
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  return <div className="two-column support-layout">
    <div className="panel form-panel"><h2>Contact support</h2><p className="muted">Tell us what you need help with. Our team will review your request.</p><form className="form-stack" onSubmit={async (event) => { event.preventDefault(); const saved = await onSubmit({ subject, message }); if (saved) { setSubject(''); setMessage(''); } }}>
      <Field label="Subject" value={subject} onChange={(event) => setSubject(event.target.value)} required minLength={3} maxLength={160} disabled={busy} />
      <label className="field">Message<textarea value={message} onChange={(event) => setMessage(event.target.value)} required minLength={10} maxLength={5000} rows={6} disabled={busy} /></label>
      <button className="button primary" disabled={busy}>Submit request</button>
    </form></div>
    <div className="panel"><h2>Your requests</h2>{data.requests?.length ? data.requests.map((request) => <div className="request-card" key={request.id}><div className="panel-heading"><strong>{request.subject}</strong><span className={`badge ${request.status}`}>{request.status.replace('_', ' ')}</span></div><p>{request.message}</p><time>{formatDate(request.createdAt)}</time>{request.adminNotes && <p className="admin-note"><strong>Support team:</strong> {request.adminNotes}</p>}</div>) : <Empty text="Your submitted requests will appear here." />}</div>
  </div>;
}

function Activity({ items }) {
  return <div className="panel"><h2>Activity history</h2><p className="muted">A private record of important events on your account.</p>
    {items.length ? <div className="timeline">{items.map((item) => <div className="timeline-item" key={item.id}><span className="timeline-dot" /><div><strong>{item.details}</strong><p>{item.type.replaceAll('_', ' ')}</p><time>{formatDate(item.createdAt)}</time></div></div>)}</div> : <Empty text="No activity has been recorded yet." />}
  </div>;
}

function Settings({ settings, onSave, onDeactivate, onDelete, busy }) {
  const [emailNotifications, setEmailNotifications] = useState(settings?.emailNotifications ?? true);
  const [marketingEmails, setMarketingEmails] = useState(settings?.marketingEmails ?? false);
  const [password, setPassword] = useState('');
  useEffect(() => { setEmailNotifications(settings?.emailNotifications ?? true); setMarketingEmails(settings?.marketingEmails ?? false); }, [settings]);
  return <div className="settings-stack">
    <div className="panel form-panel"><h2>Preferences</h2><p className="muted">Choose which updates you’d like to receive.</p><label className="toggle-row"><span><strong>Account notifications</strong><small>Important messages about your account.</small></span><input type="checkbox" checked={emailNotifications} onChange={(event) => setEmailNotifications(event.target.checked)} /></label><label className="toggle-row"><span><strong>Product updates</strong><small>Occasional news and product announcements.</small></span><input type="checkbox" checked={marketingEmails} onChange={(event) => setMarketingEmails(event.target.checked)} /></label><button className="button primary" disabled={busy} onClick={() => onSave({ emailNotifications, marketingEmails })}>Save preferences</button></div>
    <div className="panel form-panel"><h2>Account actions</h2><p className="muted">Confirm your password to deactivate or permanently delete this account.</p><Field label="Current password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
      <div className="account-actions"><button className="button warning" disabled={busy || !password} onClick={() => { if (window.confirm('Deactivate your account? You will be signed out and will no longer be able to log in.')) onDeactivate(password); }}>Deactivate account</button><button className="button destructive" disabled={busy || !password} onClick={() => { if (window.confirm('Permanently delete your account and its associated profile, activity, notifications, and support requests? This cannot be undone.')) onDelete(password); }}>Delete account</button></div>
    </div>
  </div>;
}

function AdminSupport({ items, onUpdate, busy }) {
  return <div className="panel"><h2>Manage support requests</h2><p className="muted">Administrator access only.</p>
    {items.length ? items.map((item) => <article className="request-card" key={item.id}><div className="panel-heading"><div><strong>{item.subject}</strong><p className="muted">{item.email}</p></div><span className={`badge ${item.status}`}>{item.status.replace('_', ' ')}</span></div><p>{item.message}</p><time>{formatDate(item.createdAt)}</time><label className="field compact-field">Update status<select value={item.status} disabled={busy} onChange={(event) => onUpdate(item.id, event.target.value)}><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option></select></label></article>) : <Empty text="There are no support requests." />}
  </div>;
}

function Empty({ text }) {
  return <div className="empty-state"><span>◇</span><p>{text}</p></div>;
}

function formatDate(value) {
  return value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
}
