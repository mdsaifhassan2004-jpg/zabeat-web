import { useEffect, useState } from 'react';
import { storeTokens, zabeatApi } from '../api.js';
import { useStore } from '../context/StoreContext.jsx';
import { Modal } from '../components/Modal.jsx';

export function AuthModal({ initialTab = 'login', onClose, onAuthenticated }) {
  const { setUser, refreshAllUserData, toast } = useStore();
  const [tab, setTab] = useState(initialTab);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [terms, setTerms] = useState(false);
  const [otpDest, setOtpDest] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const sendOtp = async (purpose) => {
    setError('');
    setNotice('');
    const dest = otpDest.trim();
    if (!dest) { setError('Enter your phone number or email first.'); return; }
    try {
      if (purpose === 'password_reset') {
        await zabeatApi.forgotPassword(dest);
        setNotice('Reset OTP requested if account exists.');
      } else {
        const res = await zabeatApi.requestOtp({ destination: dest, purpose });
        const ok = dest.includes('@') ? res.emailProviderConfigured : res.smsProviderConfigured;
        setNotice(ok === false ? 'OTP provider not configured on server yet.' : 'OTP requested if account exists.');
      }
      setCooldown(30);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (tab === 'login') {
        const res = await zabeatApi.login({ identifier: identifier.trim(), password });
        storeTokens(res.tokens);
        setUser(res.user);
        await refreshAllUserData();
        toast(`Welcome back, ${res.user.fullName}`);
        onClose?.();
        onAuthenticated?.();
      } else if (tab === 'otp') {
        const res = await zabeatApi.verifyOtp({ destination: otpDest.trim(), purpose: 'login', code: otpCode.trim() });
        storeTokens(res.tokens);
        setUser(res.user);
        await refreshAllUserData();
        toast(`Welcome, ${res.user.fullName}`);
        onClose?.();
        onAuthenticated?.();
      } else if (tab === 'register') {
        if (password !== confirmPassword) throw new Error('Passwords do not match.');
        if (!terms) throw new Error('Please accept the Terms & Conditions to continue.');
        const res = await zabeatApi.register({
          fullName: fullName.trim(),
          phone: phone.trim(),
          email: email.trim(),
          password,
        });
        storeTokens(res.tokens);
        setUser(res.user);
        await refreshAllUserData();
        toast(`Account created! Welcome, ${res.user.fullName}`);
        onClose?.();
        onAuthenticated?.();
      } else {
        await zabeatApi.resetPassword({
          destination: otpDest.trim(),
          code: otpCode.trim(),
          newPassword,
        });
        toast('Password reset successfully. Please sign in.');
        setTab('login');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Zabeat Account" onClose={onClose}>
      <div className="tab-row">
        {['login', 'otp', 'register', 'reset'].map((t) => (
          <button key={t} type="button" className={tab === t ? 'active' : ''} onClick={() => { setTab(t); setError(''); setNotice(''); }}>
            {t === 'login' ? 'Sign In' : t === 'otp' ? 'OTP' : t === 'register' ? 'Register' : 'Reset'}
          </button>
        ))}
      </div>

      <form className="stack-form" onSubmit={handleSubmit}>
        {tab === 'login' && (
          <>
            <div className="field"><label>Email or Phone *</label><input value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="you@example.com or +919876543210" required /></div>
            <div className="field"><label>Password *</label><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your password" required /></div>
          </>
        )}

        {tab === 'otp' && (
          <>
            <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>Receive a real 6-digit OTP via SMS or Email to sign in securely.</p>
            <div className="field"><label>Phone Number or Email *</label><input value={otpDest} onChange={(e) => setOtpDest(e.target.value)} placeholder="+919876543210 or you@example.com" required /></div>
            <div className="row-between" style={{ gap: 8 }}>
              <button className="btn-outline" type="button" disabled={cooldown > 0} onClick={() => sendOtp('login')}>
                {cooldown > 0 ? `Resend in ${cooldown}s` : 'Send OTP'}
              </button>
              <span className="muted" style={{ fontSize: '0.78rem' }}>{notice}</span>
            </div>
            <div className="field"><label>6-Digit OTP *</label><input maxLength={6} inputMode="numeric" value={otpCode} onChange={(e) => setOtpCode(e.target.value)} placeholder="123456" required /></div>
          </>
        )}

        {tab === 'register' && (
          <>
            <div className="field"><label>Full Name *</label><input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Your full name" required /></div>
            <div className="field"><label>Phone Number * (Required)</label><input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+919876543210" required /></div>
            <div className="field"><label>Email Address (optional)</label><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" /></div>
            <div className="field"><label>Password * (min 8 characters)</label><input type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Create strong password" required /></div>
            <div className="field"><label>Confirm Password *</label><input type="password" minLength={8} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Re-enter password" required /></div>
            <label className="checkbox-row">
              <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} required />
              <span>I agree to the Zabeat Terms & Conditions and Privacy Policy.</span>
            </label>
          </>
        )}

        {tab === 'reset' && (
          <>
            <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>Reset your password using a verified 6-digit OTP sent to your registered phone or email.</p>
            <div className="field"><label>Registered Phone or Email *</label><input value={otpDest} onChange={(e) => setOtpDest(e.target.value)} placeholder="+919876543210 or you@example.com" required /></div>
            <div className="row-between" style={{ gap: 8 }}>
              <button className="btn-outline" type="button" disabled={cooldown > 0} onClick={() => sendOtp('password_reset')}>
                {cooldown > 0 ? `Resend in ${cooldown}s` : 'Send Reset OTP'}
              </button>
              <span className="muted" style={{ fontSize: '0.78rem' }}>{notice}</span>
            </div>
            <div className="field"><label>6-Digit OTP *</label><input maxLength={6} inputMode="numeric" value={otpCode} onChange={(e) => setOtpCode(e.target.value)} placeholder="123456" required /></div>
            <div className="field"><label>New Password * (min 8 chars)</label><input type="password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="New strong password" required /></div>
          </>
        )}

        {error && <div className="inline-error">{error}</div>}
        <button className="btn-primary" type="submit" disabled={busy}>
          {tab === 'login' ? 'Sign In' : tab === 'otp' ? 'Verify & Sign In' : tab === 'register' ? 'Create Customer Account' : 'Reset Password'}
        </button>
        {tab === 'login' && (
          <button className="link-btn" type="button" onClick={() => setTab('reset')}>Forgot password?</button>
        )}
      </form>
    </Modal>
  );
}
