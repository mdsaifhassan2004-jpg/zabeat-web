import { useState } from 'react';
import { INDIAN_STATES_AND_UTS } from '../constants/data.js';
import { zabeatApi } from '../api.js';
import { useStore } from '../context/StoreContext.jsx';
import { Modal } from './Modal.jsx';

export function AddressModal({ existing = null, onClose, onSaved }) {
  const { user, refreshAddresses, toast } = useStore();
  const [label, setLabel] = useState(existing?.label || 'Home');
  const [recipientName, setRecipientName] = useState(existing?.recipient_name || user?.fullName || '');
  const [recipientPhone, setRecipientPhone] = useState(existing?.recipient_phone || user?.phone || '');
  const [line1, setLine1] = useState(existing?.line1 || '');
  const [line2, setLine2] = useState(existing?.line2 || '');
  const [landmark, setLandmark] = useState(existing?.landmark || '');
  const [city, setCity] = useState(existing?.city || '');
  const [postalCode, setPostalCode] = useState(existing?.postal_code || '');
  const [stateSearch, setStateSearch] = useState(existing?.state || 'Bihar');
  const [stateOpen, setStateOpen] = useState(false);
  const [isDefault, setIsDefault] = useState(existing ? Boolean(existing.is_default) : true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const matches = INDIAN_STATES_AND_UTS.filter((s) =>
    s.toLowerCase().includes(stateSearch.trim().toLowerCase())
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const chosenState = INDIAN_STATES_AND_UTS.find(
      (s) => s.toLowerCase() === stateSearch.trim().toLowerCase()
    ) || stateSearch.trim();
    if (line1.trim().length < 3 || city.trim().length < 2 || !chosenState || postalCode.trim().length < 3) {
      setError('Please complete Street / Area, City, State / UT, and valid PIN Code.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        label: label.trim() || 'Home',
        recipientName: recipientName.trim(),
        recipientPhone: recipientPhone.trim() || undefined,
        line1: line1.trim(),
        line2: line2.trim() || undefined,
        landmark: landmark.trim() || undefined,
        city: city.trim(),
        state: chosenState,
        postalCode: postalCode.trim(),
        isDefault,
      };
      const res = existing
        ? await zabeatApi.updateAddress(existing.id, payload)
        : await zabeatApi.addAddress(payload);
      await refreshAddresses();
      toast(existing ? 'Address updated' : 'Address saved');
      onSaved?.(res.address);
      onClose?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={existing ? 'Edit Delivery Address' : 'Add Delivery Address'} onClose={onClose}>
      <form className="stack-form" onSubmit={handleSubmit} noValidate>
        <div className="form-grid-2">
          <div className="field">
            <label>Label</label>
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Home / Work" required />
          </div>
          <div className="field">
            <label>Recipient Name</label>
            <input value={recipientName} onChange={(e) => setRecipientName(e.target.value)} required />
          </div>
        </div>
        <div className="field">
          <label>Recipient Phone (optional)</label>
          <input type="tel" value={recipientPhone} onChange={(e) => setRecipientPhone(e.target.value)} placeholder="+919876543210" />
        </div>
        <div className="field">
          <label>House / Street / Area *</label>
          <input value={line1} onChange={(e) => setLine1(e.target.value)} placeholder="12 Station Road, Near Mosque" required />
        </div>
        <div className="form-grid-2">
          <div className="field">
            <label>Apartment / Floor</label>
            <input value={line2} onChange={(e) => setLine2(e.target.value)} placeholder="Flat 3B" />
          </div>
          <div className="field">
            <label>Landmark</label>
            <input value={landmark} onChange={(e) => setLandmark(e.target.value)} placeholder="Opposite Central Park" />
          </div>
        </div>
        <div className="form-grid-2">
          <div className="field">
            <label>City *</label>
            <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Bhagalpur" required />
          </div>
          <div className="field">
            <label>PIN Code *</label>
            <input value={postalCode} onChange={(e) => setPostalCode(e.target.value)} placeholder="812001" required />
          </div>
        </div>
        <div className="field state-picker-wrap">
          <label>State / Union Territory * (Searchable — all 36)</label>
          <input
            type="text"
            value={stateSearch}
            onFocus={() => setStateOpen(true)}
            onBlur={() => setTimeout(() => setStateOpen(false), 150)}
            onChange={(e) => { setStateSearch(e.target.value); setStateOpen(true); }}
            placeholder="Search Indian state or UT..."
            autoComplete="off"
            required
          />
          {stateOpen && (
            <div className="state-dropdown" role="listbox">
              {matches.length ? matches.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`state-option ${s === stateSearch ? 'selected' : ''}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setStateSearch(s);
                    setStateOpen(false);
                  }}
                >
                  {s}
                </button>
              )) : <div className="state-option muted">No matching state or UT</div>}
            </div>
          )}
        </div>
        <label className="checkbox-row">
          <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
          <span>Set as default delivery address</span>
        </label>
        {error && <div className="inline-error">{error}</div>}
        <div className="action-row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn-ghost" type="button" onClick={onClose}>Cancel</button>
          <button className="btn-primary" type="submit" disabled={saving}>
            {existing ? 'Update Address' : 'Save Address'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
