import { useState } from 'react';
import { zabeatApi } from '../api.js';
import { useStore } from '../context/StoreContext.jsx';
import { AddressModal } from '../components/AddressModal.jsx';
import { Modal } from '../components/Modal.jsx';
import { fileToBase64, formatDateTime, safeImg } from '../utils/format.js';

export function ProfileView({ onNeedAuth, onOpenRestaurant, onNavigate }) {
  const {
    user,
    setUser,
    addresses,
    selectedAddressId,
    unreadNotifications,
    favoriteRestaurantIds,
    refreshAddresses,
    refreshFavorites,
    selectActiveAddress,
    signOutUser,
    confirm,
    toast,
  } = useStore();

  const [addrModal, setAddrModal] = useState(null); // null | { existing }
  const [showEditProfile, setShowEditProfile] = useState(false);
  const [showChangePwd, setShowChangePwd] = useState(false);
  const [showFavs, setShowFavs] = useState(false);
  const [supportModal, setSupportModal] = useState(null);
  const [privacyModal, setPrivacyModal] = useState(null);

  if (!user) {
    return (
      <div className="container page-pad">
        <div className="empty-state-lg">
          <h2>Sign in to manage your profile</h2>
          <p className="muted">Edit your details, save delivery addresses, view favorites, manage privacy, and contact support.</p>
          <button className="btn-primary" type="button" onClick={onNeedAuth}>Sign In / Register</button>
        </div>
      </div>
    );
  }

  const avatar = user.avatarUrl ? safeImg(user.avatarUrl, '') : '';
  const initial = (user.fullName || 'Z').charAt(0).toUpperCase();

  const handleAvatarUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { toast('Image must be under 4 MB.', 'error'); return; }
    try {
      const base64Data = await fileToBase64(file);
      const up = await zabeatApi.uploadAvatar({ fileName: file.name, mimeType: file.type || 'image/jpeg', dataBase64: base64Data });
      const res = await zabeatApi.updateProfile({ avatarUrl: up.file?.url || '' });
      setUser(res.user);
      toast('Profile picture updated');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const openSupport = async () => {
    let tickets = [];
    try {
      const res = await zabeatApi.getSupportTickets();
      tickets = res.tickets || [];
    } catch { /* ignore */ }
    setSupportModal({ tickets });
  };

  const openPrivacy = async () => {
    let consents = [];
    try {
      const res = await zabeatApi.getConsents();
      consents = res.consents || [];
    } catch { /* ignore */ }
    const mkt = consents.find((c) => (c.consent_type || c.consentType) === 'marketing');
    setPrivacyModal({ marketing: Boolean(mkt?.granted) });
  };

  return (
    <div className="container page-pad">
      <div className="profile-hero-card">
        <div className="profile-avatar-wrap">
          {avatar
            ? <img src={avatar} alt={user.fullName} className="profile-avatar" />
            : <div className="profile-avatar placeholder">{initial}</div>}
          <label className="avatar-upload-btn" title="Upload profile picture">
            <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={handleAvatarUpload} />
            Change Photo
          </label>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 style={{ margin: '0 0 4px' }}>{user.fullName}</h1>
          <div className="muted">{user.email || 'No email added'}</div>
          <div className="muted">{user.phone || 'No phone added'}</div>
          <div className="badge-row" style={{ marginTop: 10 }}>
            <span className="badge-rating">{(user.role || 'customer').replace(/_/g, ' ')}</span>
            <span className={user.phoneVerifiedAt ? 'badge-halal' : 'badge-rating'}>{user.phoneVerifiedAt ? '✓ Phone Verified' : 'Phone Unverified'}</span>
            {user.emailVerifiedAt && <span className="badge-halal">✓ Email Verified</span>}
          </div>
        </div>
        <div className="action-row" style={{ flexWrap: 'wrap' }}>
          <button className="btn-outline" type="button" onClick={() => setShowEditProfile(true)}>Edit Profile</button>
          <button className="btn-ghost" type="button" onClick={() => setShowChangePwd(true)}>Change Password</button>
          <button
            className="btn-danger"
            type="button"
            onClick={async () => {
              const ok = await confirm({ title: 'Sign Out', message: 'Sign out from your Zabeat account on this browser?', confirmLabel: 'Sign Out' });
              if (!ok) return;
              await signOutUser();
              toast('Signed out');
              onNavigate?.('home');
            }}
          >
            Sign Out
          </button>
        </div>
      </div>

      <div className="profile-grid">
        <section className="panel-card">
          <div className="row-between" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>Saved Delivery Addresses</h2>
            <button className="btn-primary btn-sm" type="button" onClick={() => setAddrModal({ existing: null })}>+ Add Address</button>
          </div>
          {addresses.length ? addresses.map((a) => (
            <div key={a.id} className={`addr-row ${selectedAddressId === a.id ? 'active' : ''}`}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="row-between" style={{ justifyContent: 'flex-start', gap: 8 }}>
                  <strong>{a.label} — {a.city}</strong>
                  {Boolean(a.is_default) && <span className="badge-halal">Default</span>}
                </div>
                <div className="muted" style={{ fontSize: '0.86rem' }}>{a.recipient_name} · {a.line1}{a.line2 ? `, ${a.line2}` : ''}</div>
                <div className="muted" style={{ fontSize: '0.82rem' }}>{a.city}, {a.state} {a.postal_code}</div>
              </div>
              <div className="action-row">
                {selectedAddressId !== a.id && (
                  <button className="btn-ghost btn-sm" type="button" onClick={async () => { await selectActiveAddress(a.id); toast('Active delivery address updated'); }}>Use</button>
                )}
                <button className="btn-ghost btn-sm" type="button" onClick={() => setAddrModal({ existing: a })}>Edit</button>
                <button
                  className="btn-danger btn-sm"
                  type="button"
                  onClick={async () => {
                    const ok = await confirm({ title: 'Delete Address', message: 'Remove this saved delivery address?', confirmLabel: 'Delete', danger: true });
                    if (!ok) return;
                    try {
                      await zabeatApi.deleteAddress(a.id);
                      await refreshAddresses();
                      toast('Address deleted');
                    } catch (err) { toast(err.message, 'error'); }
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
          )) : <div className="empty-state">No delivery addresses saved yet.</div>}
        </section>

        <section className="panel-card">
          <div className="row-between" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Account & Quick Tools</h2>
            <span className="muted" style={{ fontSize: '0.78rem' }}>{user.createdAt ? `Member since ${formatDateTime(user.createdAt).split(',')[0]}` : ''}</span>
          </div>
          <div className="tool-list">
            <button className="tool-row" type="button" onClick={() => onNavigate?.('notifications')}><span>Notifications</span><span className="badge-rating">{unreadNotifications} unread</span></button>
            <button className="tool-row" type="button" onClick={() => onNavigate?.('orders')}><span>Order History & Live Tracking</span><span>›</span></button>
            <button className="tool-row" type="button" onClick={async () => { await refreshFavorites(); setShowFavs(true); }}><span>Saved Favorite Kitchens</span><span>{favoriteRestaurantIds.size} ›</span></button>
            <button className="tool-row" type="button" onClick={openSupport}><span>Help & Support Tickets</span><span>›</span></button>
            <button className="tool-row" type="button" onClick={openPrivacy}><span>Privacy, Consents & My Data</span><span>›</span></button>
          </div>
        </section>
      </div>

      {addrModal && <AddressModal existing={addrModal.existing} onClose={() => setAddrModal(null)} />}
      {showEditProfile && <EditProfileModal user={user} onClose={() => setShowEditProfile(false)} onSaved={(u) => setUser(u)} toast={toast} />}
      {showChangePwd && <ChangePasswordModal user={user} onClose={() => setShowChangePwd(false)} onSaved={(u) => setUser(u)} toast={toast} />}

      {showFavs && (
        <Modal title="Saved Favorite Kitchens" onClose={() => setShowFavs(false)}>
          {favoriteRestaurantIds.size ? [...favoriteRestaurantIds].map((id) => (
            <div key={id} className="menu-row">
              <span>{id}</span>
              <button className="btn-outline btn-sm" type="button" onClick={() => { setShowFavs(false); onOpenRestaurant?.(id); }}>View Menu</button>
            </div>
          )) : <div className="empty-state">Tap the heart icon on any restaurant card to save it here.</div>}
        </Modal>
      )}

      {supportModal && <SupportModal initialTickets={supportModal.tickets} onClose={() => setSupportModal(null)} toast={toast} />}
      {privacyModal && <PrivacyModal initialMarketing={privacyModal.marketing} onClose={() => setPrivacyModal(null)} confirm={confirm} toast={toast} />}
    </div>
  );
}

function EditProfileModal({ user, onClose, onSaved, toast }) {
  const [fullName, setFullName] = useState(user.fullName || '');
  const [phone, setPhone] = useState(user.phone || '');
  const [email, setEmail] = useState(user.email || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await zabeatApi.updateProfile({
        fullName: fullName.trim(),
        phone: phone.trim() || undefined,
        email: email.trim() || undefined,
      });
      onSaved(res.user);
      toast('Profile updated');
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Edit Profile" onClose={onClose}>
      <form className="stack-form" onSubmit={submit}>
        <div className="field"><label>Full Name *</label><input value={fullName} onChange={(e) => setFullName(e.target.value)} required /></div>
        <div className="field"><label>Phone Number</label><input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+919876543210" /></div>
        <div className="field"><label>Email Address</label><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <p className="muted" style={{ margin: 0, fontSize: '0.78rem' }}>Changing your phone or email resets its verification badge until re-verified.</p>
        {error && <div className="inline-error">{error}</div>}
        <button className="btn-primary" type="submit" disabled={busy}>Save Changes</button>
      </form>
    </Modal>
  );
}

function ChangePasswordModal({ user, onClose, onSaved, toast }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [destination, setDestination] = useState(user.phone || user.email || '');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const sendOtp = async () => {
    try {
      await zabeatApi.requestOtp({ destination: destination.trim(), purpose: 'password_reset' });
      setNotice('OTP requested.');
    } catch (err) {
      setNotice(err.message);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const res = await zabeatApi.changePassword({
        currentPassword,
        newPassword,
        destination: destination.trim(),
        otpCode: otpCode.trim(),
      });
      onSaved(res.user);
      toast('Password updated securely');
      onClose();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title="Change Password (OTP Verified)" onClose={onClose}>
      <form className="stack-form" onSubmit={submit}>
        <div className="field"><label>Current Password *</label><input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required /></div>
        <div className="field"><label>Verified Phone or Email for OTP *</label><input value={destination} onChange={(e) => setDestination(e.target.value)} required /></div>
        <div className="row-between"><button className="btn-outline btn-sm" type="button" onClick={sendOtp}>Send OTP</button><span className="muted" style={{ fontSize: '0.78rem' }}>{notice}</span></div>
        <div className="field"><label>6-Digit OTP *</label><input maxLength={6} inputMode="numeric" value={otpCode} onChange={(e) => setOtpCode(e.target.value)} required /></div>
        <div className="field"><label>New Password * (min 8 chars)</label><input type="password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required /></div>
        {error && <div className="inline-error">{error}</div>}
        <button className="btn-primary" type="submit">Update Password</button>
      </form>
    </Modal>
  );
}

function SupportModal({ initialTickets, onClose, toast }) {
  const [subject, setSubject] = useState('');
  const [orderId, setOrderId] = useState('');
  const [message, setMessage] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    try {
      await zabeatApi.createSupportTicket({ subject: subject.trim(), orderId: orderId.trim() || undefined, message: message.trim() });
      toast('Support ticket submitted');
      onClose();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  return (
    <Modal title="Help & Support" wide onClose={onClose}>
      <form className="stack-form" onSubmit={submit}>
        <div className="field"><label>Subject *</label><input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Order issue, delivery help..." required /></div>
        <div className="field"><label>Order ID (optional)</label><input value={orderId} onChange={(e) => setOrderId(e.target.value)} placeholder="ZBT-..." /></div>
        <div className="field"><label>Message *</label><textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Tell us how we can help..." required /></div>
        <button className="btn-primary" type="submit">Submit Ticket</button>
      </form>
      <h3 style={{ margin: '12px 0 6px' }}>Recent Tickets</h3>
      {initialTickets.length ? initialTickets.map((t) => (
        <div key={t.id} className="summary-box">
          <div className="row-between"><strong>{t.subject}</strong><span className="badge-rating">{t.status || 'open'}</span></div>
          <div className="muted" style={{ fontSize: '0.84rem' }}>{t.message || ''}</div>
        </div>
      )) : <div className="empty-state">No tickets submitted yet.</div>}
    </Modal>
  );
}

function PrivacyModal({ initialMarketing, onClose, confirm, toast }) {
  const [marketing, setMarketing] = useState(initialMarketing);

  const exportData = async () => {
    try {
      const data = await zabeatApi.exportMyData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'zabeat-my-data.json';
      a.click();
      URL.revokeObjectURL(url);
      toast('Data export downloaded');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  return (
    <Modal title="Privacy, Consents & My Data" onClose={onClose}>
      <div className="stack-form">
        <label className="checkbox-row">
          <input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />
          <span>Allow promotional offers & marketing notifications</span>
        </label>
        <button
          className="btn-outline"
          type="button"
          onClick={async () => {
            try {
              await zabeatApi.recordConsent({ consentType: 'marketing', granted: marketing });
              toast('Consent preference saved');
            } catch (err) { toast(err.message, 'error'); }
          }}
        >
          Save Preference
        </button>
        <hr className="sep" />
        <button className="btn-ghost" type="button" onClick={exportData}>Download My Account Data (JSON)</button>
        <button
          className="btn-danger"
          type="button"
          onClick={async () => {
            const ok = await confirm({
              title: 'Request Account Deletion',
              message: 'Submit a deletion request for your account data? Our compliance team will process it per policy.',
              confirmLabel: 'Submit Request',
              danger: true,
            });
            if (!ok) return;
            try {
              await zabeatApi.requestAccountDeletion('Requested from customer web portal');
              toast('Account deletion request recorded');
            } catch (err) { toast(err.message, 'error'); }
          }}
        >
          Request Account Deletion
        </button>
      </div>
    </Modal>
  );
}
