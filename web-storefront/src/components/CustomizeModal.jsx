import { useMemo, useState } from 'react';
import { useStore } from '../context/StoreContext.jsx';
import { money, safeImg } from '../utils/format.js';
import { HalalBadge } from './Cards.jsx';
import { Modal } from './Modal.jsx';

export function CustomizeModal({ item, onClose, onNeedAuth, onAdded }) {
  const { publicConfig, addToCartSmart } = useStore();
  const groups = useMemo(() => {
    const map = new Map();
    (item.customizations || []).forEach((c) => {
      const g = c.groupName || c.group_name || 'Options';
      if (!map.has(g)) {
        map.set(g, {
          name: g,
          required: Boolean(c.isRequired ?? c.is_required),
          multi: Boolean(c.isMultiSelect ?? c.is_multi_select),
          options: [],
        });
      }
      map.get(g).options.push({
        id: c.id,
        name: c.optionName || c.option_name,
        delta: Number(c.priceDelta ?? c.price_delta ?? 0),
      });
    });
    return [...map.values()];
  }, [item]);

  const [selected, setSelected] = useState(() => {
    const initial = new Set();
    groups.forEach((g) => {
      if (g.required && !g.multi && g.options[0]) initial.add(g.options[0].id);
    });
    return initial;
  });
  const [qty, setQty] = useState(1);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const extra = useMemo(() => {
    let sum = 0;
    groups.forEach((g) => {
      g.options.forEach((opt) => {
        if (selected.has(opt.id)) sum += opt.delta;
      });
    });
    return sum;
  }, [groups, selected]);

  const basePrice = Number(item.price || 0);
  const isVeg = Boolean(item.isVeg ?? item.is_veg);

  const toggleOption = (group, optId) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (group.multi) {
        if (next.has(optId)) next.delete(optId);
        else next.add(optId);
      } else {
        group.options.forEach((o) => next.delete(o.id));
        next.add(optId);
      }
      return next;
    });
  };

  const handleAdd = async () => {
    setBusy(true);
    const ok = await addToCartSmart({
      foodItemId: item.id,
      quantity: qty,
      customizationIds: [...selected],
      specialInstructions: notes.trim(),
    }, onNeedAuth);
    setBusy(false);
    if (ok) {
      onClose?.();
      onAdded?.();
    }
  };

  return (
    <Modal title={item.name} onClose={onClose}>
      <div className="cust-header">
        <img src={safeImg(item.imageUrl || item.image_url, '/order/assets/biryani.jpg')} alt={item.name} />
        <div>
          <div className="badge-row">
            <HalalBadge status={item.halalStatus || item.halal_status} />
            <span className={`badge-veg ${isVeg ? 'veg' : 'nonveg'}`}>{isVeg ? 'Veg' : 'Non-Veg'}</span>
          </div>
          <p className="muted" style={{ margin: '6px 0 0' }}>{item.description || ''}</p>
        </div>
      </div>

      {groups.length ? groups.map((g) => (
        <div key={g.name} className="cust-group">
          <div className="row-between">
            <strong>{g.name}</strong>
            <span className={g.required ? 'accent-orange' : 'muted'} style={{ fontSize: '0.78rem' }}>
              {g.required ? 'Required' : 'Optional'}{g.multi ? ' · Multi-select' : ''}
            </span>
          </div>
          {g.options.map((opt) => (
            <label key={opt.id} className="cust-option">
              <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <input
                  type={g.multi ? 'checkbox' : 'radio'}
                  name={`cust_${g.name}`}
                  checked={selected.has(opt.id)}
                  onChange={() => toggleOption(g, opt.id)}
                />
                <span>{opt.name}</span>
              </span>
              <span className="muted">{opt.delta > 0 ? `+${money(opt.delta, publicConfig.currency)}` : 'Included'}</span>
            </label>
          ))}
        </div>
      )) : <p className="muted">No extra customizations for this dish.</p>}

      <div className="field" style={{ marginTop: 6 }}>
        <label>Special cooking instructions</label>
        <textarea rows={2} maxLength={250} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Less spicy, extra chutney, no onions..." />
      </div>

      <div className="row-between" style={{ marginTop: 10, gap: 12 }}>
        <div className="qty-box">
          <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))}>−</button>
          <span>{qty}</span>
          <button type="button" onClick={() => setQty((q) => Math.min(20, q + 1))}>+</button>
        </div>
        <button className="btn-primary" style={{ flex: 1 }} type="button" disabled={busy} onClick={handleAdd}>
          Add · {money((basePrice + extra) * qty, publicConfig.currency)}
        </button>
      </div>
    </Modal>
  );
}
