import 'package:flutter/material.dart';

import '../core/theme.dart';
import '../state/app_state.dart';

class AuthScreen extends StatefulWidget {
  const AuthScreen({super.key, required this.appState});
  final ZabeatAppState appState;

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  final TextEditingController _nameCtrl = TextEditingController();
  final TextEditingController _emailCtrl = TextEditingController();
  final TextEditingController _phoneCtrl = TextEditingController();
  final TextEditingController _passCtrl = TextEditingController();
  final TextEditingController _otpCtrl = TextEditingController();

  String _mode = 'login'; // login | register | reset
  bool _busy = false;
  String? _error;
  String? _info;

  @override
  void dispose() {
    _nameCtrl.dispose();
    _emailCtrl.dispose();
    _phoneCtrl.dispose();
    _passCtrl.dispose();
    _otpCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _busy = true;
      _error = null;
      _info = null;
    });
    try {
      if (_mode == 'login') {
        final String id = _emailCtrl.text.trim().isNotEmpty ? _emailCtrl.text.trim() : _phoneCtrl.text.trim();
        await widget.appState.signIn(id, _passCtrl.text);
      } else if (_mode == 'register') {
        await widget.appState.registerCustomer(
          fullName: _nameCtrl.text.trim(),
          email: _emailCtrl.text.trim(),
          phone: _phoneCtrl.text.trim(),
          password: _passCtrl.text,
        );
      } else {
        final String dest = _emailCtrl.text.trim().isNotEmpty ? _emailCtrl.text.trim() : _phoneCtrl.text.trim();
        await widget.appState.api.resetPassword(
          destination: dest,
          code: _otpCtrl.text.trim(),
          newPassword: _passCtrl.text,
        );
        setState(() {
          _mode = 'login';
          _info = 'Password updated. Sign in with your new password.';
        });
      }
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _requestResetOtp() async {
    setState(() {
      _busy = true;
      _error = null;
      _info = null;
    });
    try {
      final String dest = _emailCtrl.text.trim().isNotEmpty ? _emailCtrl.text.trim() : _phoneCtrl.text.trim();
      await widget.appState.api.forgotPassword(dest);
      setState(() => _info = 'If your account exists, a 6-digit reset OTP has been dispatched.');
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  Row(
                    children: <Widget>[
                      Container(
                        width: 44,
                        height: 44,
                        decoration: BoxDecoration(
                          color: ZabeatColors.emerald,
                          borderRadius: BorderRadius.circular(12),
                        ),
                        alignment: Alignment.center,
                        child: const Text(
                          'Z',
                          style: TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w900),
                        ),
                      ),
                      const SizedBox(width: 12),
                      const Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Text('ZABEAT', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w900, letterSpacing: 0.5)),
                          Text('Verified Halal Food Delivery', style: TextStyle(color: ZabeatColors.textMuted, fontSize: 12)),
                        ],
                      ),
                    ],
                  ),
                  const SizedBox(height: 26),
                  SegmentedButton<String>(
                    segments: const <ButtonSegment<String>>[
                      ButtonSegment<String>(value: 'login', label: Text('Sign In')),
                      ButtonSegment<String>(value: 'register', label: Text('Register')),
                      ButtonSegment<String>(value: 'reset', label: Text('Reset')),
                    ],
                    selected: <String>{_mode},
                    onSelectionChanged: (Set<String> s) => setState(() {
                      _mode = s.first;
                      _error = null;
                      _info = null;
                    }),
                  ),
                  const SizedBox(height: 20),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(20),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: <Widget>[
                          if (_mode == 'register') ...<Widget>[
                            TextField(
                              controller: _nameCtrl,
                              decoration: const InputDecoration(labelText: 'Full Name', prefixIcon: Icon(Icons.person_outline)),
                            ),
                            const SizedBox(height: 12),
                          ],
                          TextField(
                            controller: _emailCtrl,
                            keyboardType: TextInputType.emailAddress,
                            decoration: const InputDecoration(labelText: 'Email Address', prefixIcon: Icon(Icons.email_outlined)),
                          ),
                          const SizedBox(height: 12),
                          TextField(
                            controller: _phoneCtrl,
                            keyboardType: TextInputType.phone,
                            decoration: const InputDecoration(labelText: 'Phone Number (optional if email given)', prefixIcon: Icon(Icons.phone_outlined)),
                          ),
                          if (_mode == 'reset') ...<Widget>[
                            const SizedBox(height: 10),
                            OutlinedButton(
                              onPressed: _busy ? null : _requestResetOtp,
                              child: const Text('Send Reset OTP'),
                            ),
                            const SizedBox(height: 12),
                            TextField(
                              controller: _otpCtrl,
                              keyboardType: TextInputType.number,
                              decoration: const InputDecoration(labelText: '6-Digit OTP'),
                            ),
                          ],
                          const SizedBox(height: 12),
                          TextField(
                            controller: _passCtrl,
                            obscureText: true,
                            decoration: InputDecoration(
                              labelText: _mode == 'reset' ? 'New Password' : 'Password',
                              prefixIcon: const Icon(Icons.lock_outline),
                            ),
                          ),
                          if (_error != null) ...<Widget>[
                            const SizedBox(height: 12),
                            Text(_error!, style: const TextStyle(color: ZabeatColors.danger, fontSize: 12)),
                          ],
                          if (_info != null) ...<Widget>[
                            const SizedBox(height: 12),
                            Text(_info!, style: const TextStyle(color: ZabeatColors.emerald, fontSize: 12)),
                          ],
                          const SizedBox(height: 18),
                          FilledButton(
                            onPressed: _busy ? null : _submit,
                            child: _busy
                                ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                                : Text(_mode == 'login' ? 'Sign In' : _mode == 'register' ? 'Create Account' : 'Reset Password'),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
