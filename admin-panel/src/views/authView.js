import { apiRequest, setStoredTokens } from '../api.js';
import { el, field, toast, clear } from '../components/ui.js';

export function renderAuthView(container, onAuthenticated) {
  let mode = 'login';

  const draw = () => {
    clear(container);

    const formHolder = el('div');

    if (mode === 'login') {
      const idInput = el('input', { type: 'text', placeholder: 'admin@zabeat.com or +91...', required: true });
      const pwInput = el('input', { type: 'password', placeholder: 'Password', required: true });
      const errNode = el('p', { style: { color: '#c0392b', fontSize: '12px', margin: '0 0 10px' } });
      const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary btn-block', text: 'Sign in' });

      const form = el('form', {
        onSubmit: async (e) => {
          e.preventDefault();
          errNode.textContent = '';
          submitBtn.disabled = true;
          try {
            const res = await apiRequest('/api/auth/login', {
              method: 'POST',
              body: { identifier: idInput.value.trim(), password: pwInput.value },
            });
            setStoredTokens(res.tokens);
            toast(`Welcome back, ${res.user.fullName}`);
            await onAuthenticated();
          } catch (err) {
            errNode.textContent = err.message;
          } finally {
            submitBtn.disabled = false;
          }
        },
      }, [
        field('Email or Phone', idInput),
        field('Password', pwInput),
        errNode,
        submitBtn,
      ]);
      formHolder.appendChild(form);
    } else if (mode === 'register') {
      const nameIn = el('input', { type: 'text', required: true, placeholder: 'Full Name' });
      const emailIn = el('input', { type: 'email', placeholder: 'you@example.com' });
      const phoneIn = el('input', { type: 'tel', required: true, placeholder: '+919876543210' });
      const pwIn = el('input', { type: 'password', required: true, placeholder: 'Min 8 chars, letters + numbers' });
      const roleIn = el('select', {}, [
        el('option', { value: 'restaurant_owner', text: 'Restaurant Owner' }),
        el('option', { value: 'delivery_partner', text: 'Delivery Partner' }),
      ]);
      const errNode = el('p', { style: { color: '#c0392b', fontSize: '12px', margin: '0 0 10px' } });
      const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary btn-block', text: 'Create Partner Account' });

      const form = el('form', {
        onSubmit: async (e) => {
          e.preventDefault();
          errNode.textContent = '';
          submitBtn.disabled = true;
          try {
            const res = await apiRequest('/api/auth/register', {
              method: 'POST',
              body: {
                fullName: nameIn.value.trim(),
                email: emailIn.value.trim() || undefined,
                phone: phoneIn.value.trim(),
                password: pwIn.value,
                role: roleIn.value,
              },
            });
            setStoredTokens(res.tokens);
            toast('Account created successfully.');
            await onAuthenticated();
          } catch (err) {
            errNode.textContent = err.message;
          } finally {
            submitBtn.disabled = false;
          }
        },
      }, [
        field('Account Type', roleIn),
        field('Full Name', nameIn),
        field('Email', emailIn),
        field('Phone *', phoneIn),
        field('Password', pwIn),
        errNode,
        submitBtn,
      ]);
      formHolder.appendChild(form);
    } else {
      const destIn = el('input', { type: 'text', required: true, placeholder: 'Email or phone' });
      const codeIn = el('input', { type: 'text', placeholder: '6-digit reset OTP' });
      const newPwIn = el('input', { type: 'password', placeholder: 'New password' });
      const msgNode = el('p', { style: { fontSize: '12px', color: '#0f5c4d' } });

      formHolder.appendChild(el('form', {
        onSubmit: async (e) => {
          e.preventDefault();
          try {
            await apiRequest('/api/auth/password/forgot', { method: 'POST', body: { destination: destIn.value.trim() } });
            msgNode.textContent = 'Reset code dispatched if account exists.';
          } catch (err) { toast(err.message, 'error'); }
        },
      }, [
        field('Registered Email or Phone', destIn),
        el('button', { type: 'submit', className: 'btn btn-secondary btn-block', text: 'Send Reset OTP' }),
      ]));

      formHolder.appendChild(el('div', { style: { marginTop: '14px' } }, [
        field('6-Digit OTP', codeIn),
        field('New Password', newPwIn),
        el('button', {
          type: 'button',
          className: 'btn btn-primary btn-block',
          text: 'Reset Password',
          onClick: async () => {
            try {
              await apiRequest('/api/auth/password/reset', {
                method: 'POST',
                body: { destination: destIn.value.trim(), code: codeIn.value.trim(), newPassword: newPwIn.value },
              });
              toast('Password reset. Please sign in.');
              mode = 'login';
              draw();
            } catch (err) { toast(err.message, 'error'); }
          },
        }),
        msgNode,
      ]));
    }

    const shell = el('div', { className: 'auth-shell' }, [
      el('div', { className: 'auth-hero' }, [
        el('div', { className: 'brand-mark' }, [
          el('div', { className: 'brand-dot', text: 'Z' }),
          el('span', { text: 'ZABEAT' }),
        ]),
        el('div', {}, [
          el('h1', { text: 'Verified Halal Food Ordering & Delivery Operations.' }),
          el('p', { text: 'Unified console for Administrators, Restaurant Owners, and Delivery Partners — with strict halal document verification, server-verified payments, and immutable audit trails.' }),
          el('div', { className: 'auth-pillars' }, [
            el('div', { className: 'auth-pillar' }, [el('strong', { text: 'Admin Console' }), 'Approvals, halal verification, finance & RBAC']),
            el('div', { className: 'auth-pillar' }, [el('strong', { text: 'Restaurant Portal' }), 'Menus, halal docs, live orders & payouts']),
            el('div', { className: 'auth-pillar' }, [el('strong', { text: 'Delivery Portal' }), 'Assignments, live GPS pings & OTP handoff']),
          ]),
        ]),
        el('div', { style: { fontSize: '12px', color: 'rgba(255,255,255,0.68)' }, text: 'Zabeat Platform v1.0 · Security-First Architecture' }),
      ]),
      el('div', { className: 'auth-panel' }, [
        el('div', { className: 'auth-card' }, [
          el('div', { className: 'auth-tabs' }, [
            el('button', { className: `auth-tab ${mode === 'login' ? 'active' : ''}`, text: 'Sign In', onClick: () => { mode = 'login'; draw(); } }),
            el('button', { className: `auth-tab ${mode === 'register' ? 'active' : ''}`, text: 'Partner Signup', onClick: () => { mode = 'register'; draw(); } }),
            el('button', { className: `auth-tab ${mode === 'reset' ? 'active' : ''}`, text: 'Reset', onClick: () => { mode = 'reset'; draw(); } }),
          ]),
          formHolder,
        ]),
      ]),
    ]);

    container.appendChild(shell);
  };

  draw();
}
