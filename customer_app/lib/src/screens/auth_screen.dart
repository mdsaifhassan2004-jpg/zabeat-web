import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../core/theme.dart';
import '../state/app_state.dart';

enum _AuthMode { login, register, reset }

class AuthScreen extends StatefulWidget {
  const AuthScreen({super.key, required this.appState});
  final ZabeatAppState appState;

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  final GlobalKey<FormState> _formKey = GlobalKey<FormState>();

  final TextEditingController _nameCtrl = TextEditingController();
  final TextEditingController _identifierCtrl = TextEditingController();
  final TextEditingController _emailCtrl = TextEditingController();
  final TextEditingController _phoneCtrl = TextEditingController();
  final TextEditingController _passCtrl = TextEditingController();
  final TextEditingController _confirmPassCtrl = TextEditingController();
  final TextEditingController _otpCtrl = TextEditingController();

  _AuthMode _mode = _AuthMode.login;
  bool _useOtpLogin = false;
  bool _obscurePassword = true;
  bool _acceptedTerms = false;
  bool _busy = false;
  String? _error;
  String? _info;
  Timer? _cooldownTimer;
  int _otpCooldown = 0;

  @override
  void dispose() {
    _cooldownTimer?.cancel();
    _nameCtrl.dispose();
    _identifierCtrl.dispose();
    _emailCtrl.dispose();
    _phoneCtrl.dispose();
    _passCtrl.dispose();
    _confirmPassCtrl.dispose();
    _otpCtrl.dispose();
    super.dispose();
  }

  void _startOtpCooldown([int seconds = 30]) {
    _cooldownTimer?.cancel();
    setState(() => _otpCooldown = seconds);
    _cooldownTimer = Timer.periodic(const Duration(seconds: 1), (Timer timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      if (_otpCooldown <= 1) {
        timer.cancel();
        setState(() => _otpCooldown = 0);
      } else {
        setState(() => _otpCooldown -= 1);
      }
    });
  }

  void _switchMode(_AuthMode next) {
    setState(() {
      _mode = next;
      _error = null;
      _info = null;
      _formKey.currentState?.reset();
    });
  }

  String? _validatePassword(String? value) {
    final String v = value ?? '';
    if (_mode == _AuthMode.login) {
      if (v.isEmpty) return 'Enter your password';
      return null;
    }
    if (v.length < 8 || v.length > 128) {
      return 'Password must be 8–128 characters';
    }
    if (!RegExp(r'[A-Za-z]').hasMatch(v) || !RegExp(r'[0-9]').hasMatch(v)) {
      return 'Include at least one letter and one number';
    }
    return null;
  }

  String? _validateOtp(String? value) {
    final String v = (value ?? '').trim();
    if (!RegExp(r'^\d{6}$').hasMatch(v)) {
      return 'Enter the 6-digit OTP code';
    }
    return null;
  }

  Future<void> _sendOtp(String purpose) async {
    final String dest = _identifierCtrl.text.trim();
    if (dest.length < 5) {
      setState(() => _error = 'Enter your registered email or phone number first.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _info = null;
    });
    try {
      int? expiresIn;
      if (purpose == 'password_reset') {
        await widget.appState.api.forgotPassword(dest);
      } else {
        final Map<String, dynamic> res = await widget.appState.api.requestOtp(destination: dest, purpose: purpose);
        expiresIn = res['expiresInSeconds'] as int?;
      }
      _startOtpCooldown(30);
      if (mounted) {
        final String expiryNote = expiresIn != null ? ' Expires in ${(expiresIn / 60).ceil()} min.' : '';
        setState(() {
          _info = 'If your account is eligible, a 6-digit OTP has been sent.$expiryNote';
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    if (_mode == _AuthMode.register && !_acceptedTerms) {
      setState(() => _error = 'Please accept the Terms & Conditions to create an account.');
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
      _info = null;
    });

    try {
      switch (_mode) {
        case _AuthMode.login:
          if (_useOtpLogin) {
            await widget.appState.signInWithOtp(
              _identifierCtrl.text.trim(),
              _otpCtrl.text.trim(),
            );
          } else {
            await widget.appState.signIn(
              _identifierCtrl.text.trim(),
              _passCtrl.text,
            );
          }
        case _AuthMode.register:
          await widget.appState.registerCustomer(
            fullName: _nameCtrl.text.trim(),
            email: _emailCtrl.text.trim(),
            phone: _phoneCtrl.text.trim(),
            password: _passCtrl.text,
          );
        case _AuthMode.reset:
          await widget.appState.api.resetPassword(
            destination: _identifierCtrl.text.trim(),
            code: _otpCtrl.text.trim(),
            newPassword: _passCtrl.text,
          );
          if (mounted) {
            setState(() {
              _mode = _AuthMode.login;
              _useOtpLogin = false;
              _passCtrl.clear();
              _otpCtrl.clear();
              _info = 'Password updated. Sign in with your new password.';
            });
          }
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final String? displayError = _error ?? widget.appState.errorMessage;

    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  _buildHeroHeader(),
                  const SizedBox(height: 20),
                  SegmentedButton<_AuthMode>(
                    segments: const <ButtonSegment<_AuthMode>>[
                      ButtonSegment<_AuthMode>(
                        value: _AuthMode.login,
                        icon: Icon(Icons.login, size: 17),
                        label: Text('Sign In'),
                      ),
                      ButtonSegment<_AuthMode>(
                        value: _AuthMode.register,
                        icon: Icon(Icons.person_add_outlined, size: 17),
                        label: Text('Register'),
                      ),
                      ButtonSegment<_AuthMode>(
                        value: _AuthMode.reset,
                        icon: Icon(Icons.lock_reset, size: 17),
                        label: Text('Reset'),
                      ),
                    ],
                    selected: <_AuthMode>{_mode},
                    onSelectionChanged: (Set<_AuthMode> s) => _switchMode(s.first),
                  ),
                  const SizedBox(height: 16),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(20),
                      child: AutofillGroup(
                        child: Form(
                          key: _formKey,
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: <Widget>[
                              Text(
                                _mode == _AuthMode.login
                                    ? 'Welcome back'
                                    : _mode == _AuthMode.register
                                        ? 'Create your customer account'
                                        : 'Reset your password',
                                style: const TextStyle(
                                  fontSize: 18,
                                  fontWeight: FontWeight.w800,
                                  color: ZabeatColors.textPrimary,
                                ),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                _mode == _AuthMode.login
                                    ? 'Order from admin-verified halal kitchens near you.'
                                    : _mode == _AuthMode.register
                                        ? 'Track live orders, save addresses, and reorder in seconds.'
                                        : 'Request a 6-digit verification code to set a new password.',
                                style: const TextStyle(fontSize: 12, color: ZabeatColors.textMuted),
                              ),
                              const SizedBox(height: 16),
                              if (_mode == _AuthMode.login) ...<Widget>[
                                Wrap(
                                  spacing: 8,
                                  children: <Widget>[
                                    ChoiceChip(
                                      label: const Text('Password'),
                                      selected: !_useOtpLogin,
                                      onSelected: _busy
                                          ? null
                                          : (_) => setState(() {
                                                _useOtpLogin = false;
                                                _error = null;
                                                _info = null;
                                              }),
                                    ),
                                    ChoiceChip(
                                      label: const Text('6-Digit OTP'),
                                      selected: _useOtpLogin,
                                      onSelected: _busy
                                          ? null
                                          : (_) => setState(() {
                                                _useOtpLogin = true;
                                                _error = null;
                                                _info = null;
                                              }),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 14),
                              ],
                              if (_mode == _AuthMode.register) ...<Widget>[
                                TextFormField(
                                  controller: _nameCtrl,
                                  textInputAction: TextInputAction.next,
                                  autofillHints: const <String>[AutofillHints.name],
                                  decoration: const InputDecoration(
                                    labelText: 'Full Name',
                                    prefixIcon: Icon(Icons.person_outline),
                                  ),
                                  validator: (String? v) {
                                    if ((v ?? '').trim().length < 2) {
                                      return 'Enter your full name (min 2 characters)';
                                    }
                                    return null;
                                  },
                                ),
                                const SizedBox(height: 12),
                                TextFormField(
                                  controller: _emailCtrl,
                                  keyboardType: TextInputType.emailAddress,
                                  textInputAction: TextInputAction.next,
                                  autofillHints: const <String>[AutofillHints.email],
                                  decoration: const InputDecoration(
                                    labelText: 'Email Address',
                                    prefixIcon: Icon(Icons.email_outlined),
                                  ),
                                  validator: (String? v) {
                                    final String s = (v ?? '').trim();
                                    if (s.isNotEmpty && !RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(s)) {
                                      return 'Enter a valid email address';
                                    }
                                    return null;
                                  },
                                ),
                                const SizedBox(height: 12),
                                TextFormField(
                                  controller: _phoneCtrl,
                                  keyboardType: TextInputType.phone,
                                  textInputAction: TextInputAction.next,
                                  autofillHints: const <String>[AutofillHints.telephoneNumber],
                                  decoration: const InputDecoration(
                                    labelText: 'Phone Number *',
                                    hintText: '+919876543210',
                                    prefixIcon: Icon(Icons.phone_outlined),
                                  ),
                                  validator: (String? v) {
                                    final String cleaned = (v ?? '').trim().replaceAll(RegExp(r'[\s()-]'), '');
                                    if (cleaned.isEmpty) {
                                      return 'Phone number is required';
                                    }
                                    if (!RegExp(r'^\+?[0-9]{7,15}$').hasMatch(cleaned)) {
                                      return 'Enter a valid phone number (7–15 digits)';
                                    }
                                    return null;
                                  },
                                ),
                              ] else ...<Widget>[
                                TextFormField(
                                  controller: _identifierCtrl,
                                  keyboardType: TextInputType.emailAddress,
                                  textInputAction: TextInputAction.next,
                                  autofillHints: const <String>[
                                    AutofillHints.username,
                                    AutofillHints.email,
                                    AutofillHints.telephoneNumber,
                                  ],
                                  decoration: const InputDecoration(
                                    labelText: 'Email or Phone Number',
                                    hintText: 'you@example.com or +919876543210',
                                    prefixIcon: Icon(Icons.alternate_email),
                                  ),
                                  validator: (String? v) {
                                    if ((v ?? '').trim().length < 3) {
                                      return 'Enter your email or phone number';
                                    }
                                    return null;
                                  },
                                ),
                              ],
                              if (_mode == _AuthMode.reset ||
                                  (_mode == _AuthMode.login && _useOtpLogin)) ...<Widget>[
                                const SizedBox(height: 10),
                                OutlinedButton.icon(
                                  onPressed: (_busy || _otpCooldown > 0)
                                      ? null
                                      : () => _sendOtp(
                                            _mode == _AuthMode.reset ? 'password_reset' : 'login',
                                          ),
                                  icon: const Icon(Icons.sms_outlined, size: 18),
                                  label: Text(
                                    _otpCooldown > 0
                                        ? 'Resend OTP in ${_otpCooldown}s'
                                        : (_mode == _AuthMode.reset ? 'Send Reset OTP' : 'Send Login OTP'),
                                  ),
                                ),
                                const SizedBox(height: 12),
                                TextFormField(
                                  controller: _otpCtrl,
                                  keyboardType: TextInputType.number,
                                  maxLength: 6,
                                  textInputAction: _mode == _AuthMode.reset
                                      ? TextInputAction.next
                                      : TextInputAction.done,
                                  autofillHints: const <String>[AutofillHints.oneTimeCode],
                                  decoration: const InputDecoration(
                                    labelText: '6-Digit OTP',
                                    counterText: '',
                                    prefixIcon: Icon(Icons.pin_outlined),
                                  ),
                                  validator: _validateOtp,
                                  onFieldSubmitted: (_) {
                                    if (_mode == _AuthMode.login && _useOtpLogin) _submit();
                                  },
                                ),
                              ],
                              if (!(_mode == _AuthMode.login && _useOtpLogin)) ...<Widget>[
                                const SizedBox(height: 12),
                                TextFormField(
                                  controller: _passCtrl,
                                  obscureText: _obscurePassword,
                                  textInputAction: TextInputAction.done,
                                  autofillHints: <String>[
                                    _mode == _AuthMode.login
                                        ? AutofillHints.password
                                        : AutofillHints.newPassword,
                                  ],
                                  decoration: InputDecoration(
                                    labelText: _mode == _AuthMode.reset ? 'New Password' : 'Password',
                                    prefixIcon: const Icon(Icons.lock_outline),
                                    suffixIcon: IconButton(
                                      tooltip: _obscurePassword ? 'Show password' : 'Hide password',
                                      icon: Icon(
                                        _obscurePassword
                                            ? Icons.visibility_outlined
                                            : Icons.visibility_off_outlined,
                                      ),
                                      onPressed: () =>
                                          setState(() => _obscurePassword = !_obscurePassword),
                                    ),
                                  ),
                                  validator: _validatePassword,
                                  onFieldSubmitted: (_) => _submit(),
                                ),
                                if (_mode == _AuthMode.register || _mode == _AuthMode.reset) ...<Widget>[
                                  const SizedBox(height: 12),
                                  TextFormField(
                                    controller: _confirmPassCtrl,
                                    obscureText: _obscurePassword,
                                    textInputAction: TextInputAction.done,
                                    decoration: const InputDecoration(
                                      labelText: 'Confirm Password',
                                      prefixIcon: Icon(Icons.lock_reset_outlined),
                                    ),
                                    validator: (String? v) {
                                      if ((v ?? '').isEmpty) return 'Confirm your password';
                                      if (v != _passCtrl.text) return 'Passwords do not match';
                                      return null;
                                    },
                                    onFieldSubmitted: (_) => _submit(),
                                  ),
                                ],
                                if (_mode == _AuthMode.register) ...<Widget>[
                                  const SizedBox(height: 8),
                                  CheckboxListTile(
                                    contentPadding: EdgeInsets.zero,
                                    controlAffinity: ListTileControlAffinity.leading,
                                    value: _acceptedTerms,
                                    onChanged: _busy
                                        ? null
                                        : (bool? v) => setState(() {
                                              _acceptedTerms = v ?? false;
                                              _error = null;
                                            }),
                                    title: const Text(
                                      'I accept the Zabeat Terms & Conditions and Privacy Policy',
                                      style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                                    ),
                                  ),
                                ],
                                if (_mode == _AuthMode.login)
                                  Align(
                                    alignment: Alignment.centerRight,
                                    child: TextButton(
                                      onPressed: _busy ? null : () => _switchMode(_AuthMode.reset),
                                      child: const Text('Forgot password?'),
                                    ),
                                  ),
                              ],
                              if (displayError != null && displayError.isNotEmpty) ...<Widget>[
                                const SizedBox(height: 10),
                                Container(
                                  padding: const EdgeInsets.all(10),
                                  decoration: BoxDecoration(
                                    color: ZabeatColors.dangerSoft,
                                    borderRadius: BorderRadius.circular(8),
                                  ),
                                  child: Text(
                                    displayError,
                                    style: const TextStyle(color: ZabeatColors.danger, fontSize: 12),
                                  ),
                                ),
                              ],
                              if (_info != null) ...<Widget>[
                                const SizedBox(height: 10),
                                Container(
                                  padding: const EdgeInsets.all(10),
                                  decoration: BoxDecoration(
                                    color: ZabeatColors.emeraldSoft,
                                    borderRadius: BorderRadius.circular(8),
                                  ),
                                  child: Text(
                                    _info!,
                                    style: const TextStyle(color: ZabeatColors.emeraldDark, fontSize: 12),
                                  ),
                                ),
                              ],
                              const SizedBox(height: 16),
                              FilledButton(
                                onPressed: _busy ? null : _submit,
                                child: _busy
                                    ? const SizedBox(
                                        height: 18,
                                        width: 18,
                                        child: CircularProgressIndicator(
                                          strokeWidth: 2,
                                          color: Colors.white,
                                        ),
                                      )
                                    : Text(
                                        _mode == _AuthMode.login
                                            ? (_useOtpLogin ? 'Verify & Sign In' : 'Sign In')
                                            : _mode == _AuthMode.register
                                                ? 'Create Account'
                                                : 'Reset Password',
                                      ),
                              ),
                            ],
                          ),
                        ),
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

  Widget _buildHeroHeader() {
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          colors: <Color>[ZabeatColors.emeraldDark, ZabeatColors.emerald],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        children: <Widget>[
          Container(
            width: 48,
            height: 48,
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(12),
            ),
            alignment: Alignment.center,
            child: const Text(
              'Z',
              style: TextStyle(
                color: ZabeatColors.emerald,
                fontSize: 24,
                fontWeight: FontWeight.w900,
              ),
            ),
          ),
          const SizedBox(width: 14),
          const Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(
                  'ZABEAT',
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: 22,
                    fontWeight: FontWeight.w900,
                    letterSpacing: 0.6,
                  ),
                ),
                SizedBox(height: 2),
                Text(
                  'Verified Halal Food Ordering & Delivery',
                  style: TextStyle(color: Colors.white70, fontSize: 12),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
