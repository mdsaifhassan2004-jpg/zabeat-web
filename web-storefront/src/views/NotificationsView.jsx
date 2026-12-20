import { useEffect, useState } from 'react';
import { zabeatApi } from '../api.js';
import { useStore } from '../context/StoreContext.jsx';
import { formatDateTime } from '../utils/format.js';

export function NotificationsView({ onNeedAuth, onTrackOrder }) {
  const { user, notifications, unreadNotifications, refreshNotifications, toast } = useStore();
  const [loading, setLoading] = useState(Boolean(user));

  useEffect(() => {
    if (!user) return;
    setLoading(true);
    refreshNotifications().finally(() => setLoading(false));
  }, [user, refreshNotifications]);

  if (!user) {
    return (
      <div className="container page-pad">
        <div className="empty-state-lg">
          <h2>Sign in to view notifications</h2>
          <button className="btn-primary" type="button" onClick={onNeedAuth}>Sign In</button>
        </div>
      </div>
    );
  }

  return (
    <div className="container page-pad" style={{ maxWidth: 780 }}>
      <div className="section-head">
        <div>
          <h1 style={{ margin: '0 0 4px' }}>Notifications</h1>
          <span className="sub">{unreadNotifications} unread</span>
        </div>
        {unreadNotifications > 0 && (
          <button
            className="btn-outline btn-sm"
            type="button"
            onClick={async () => {
              try {
                await zabeatApi.markAllNotificationsRead();
                await refreshNotifications();
                toast('All notifications marked read');
              } catch (err) { toast(err.message, 'error'); }
            }}
          >
            Mark all read
          </button>
        )}
      </div>

      {loading ? (
        <div className="empty-state">Loading notifications...</div>
      ) : notifications.length ? notifications.map((n) => (
        <article
          key={n.id}
          className={`notif-card ${n.is_read ? '' : 'unread'}`}
          onClick={async () => {
            try { await zabeatApi.markNotificationRead(n.id); } catch { /* ignore */ }
            if (n.reference_type === 'order' && n.reference_id) {
              onTrackOrder?.(n.reference_id);
            } else {
              refreshNotifications();
            }
          }}
        >
          <div className="row-between">
            <strong>{n.title}</strong>
            <span className="muted" style={{ fontSize: '0.75rem' }}>{formatDateTime(n.created_at)}</span>
          </div>
          <p className="muted" style={{ margin: '6px 0 0', fontSize: '0.86rem' }}>{n.body}</p>
        </article>
      )) : (
        <div className="empty-state-lg">
          <h3>All caught up!</h3>
          <p className="muted">Order updates and offers will appear here.</p>
        </div>
      )}
    </div>
  );
}
