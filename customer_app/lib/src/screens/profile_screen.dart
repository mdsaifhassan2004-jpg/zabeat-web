import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:material_ui/material_ui.dart';

import '../core/formatters.dart';
import '../core/indian_states.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../state/app_state.dart';
import '../widgets/common_widgets.dart';

Future<void> showAddressFormDialog(
  BuildContext context,
  ZabeatAppState appState, {
  AddressModel? existing,
}) async {
  await showDialog<void>(
    context: context,
    builder: (_) => _AddressDialog(
      appState: appState,
      rootContext: context,
      existing: existing,
    ),
  );
}

class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key, required this.appState});
  final ZabeatAppState appState;

  Future<void> _showEditProfileDialog(BuildContext context) async {
    final ZabeatUser? u = appState.user;
    if (u == null) return;
    await showDialog<void>(
      context: context,
      builder: (_) => _EditProfileDialog(appState: appState, user: u, rootContext: context),
    );
  }

  Future<void> _showChangePasswordDialog(BuildContext context) async {
    await showDialog<void>(
      context: context,
      builder: (_) => _ChangePasswordDialog(appState: appState, rootContext: context),
    );
  }

  Future<void> _showUploadAvatarDialog(BuildContext context) async {
    await showDialog<void>(
      context: context,
      builder: (_) => _UploadAvatarDialog(appState: appState, rootContext: context),
    );
  }

  Future<void> _showAddressDialog(BuildContext context, {AddressModel? existing}) async {
    await showDialog<void>(
      context: context,
      builder: (_) => _AddressDialog(
        appState: appState,
        rootContext: context,
        existing: existing,
      ),
    );
  }

  Future<void> _deleteAddress(BuildContext context, AddressModel addr) async {
    final bool? confirmed = await showDialog<bool>(
      context: context,
      builder: (BuildContext ctx) => AlertDialog(
        title: const Text('Delete Address'),
        content: Text('Remove "${addr.label} — ${addr.line1}"?'),
        actions: <Widget>[
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('Delete')),
        ],
      ),
    );
    if (confirmed != true) return;
    try {
      await appState.api.deleteAddress(addr.id);
      await appState.refreshAddresses();
    } catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final ZabeatUser? u = appState.user;

    return Scaffold(
      appBar: AppBar(title: const Text('Profile & Addresses')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: <Widget>[
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                children: <Widget>[
                  Row(
                    children: <Widget>[
                      Stack(
                        children: <Widget>[
                          ClipOval(
                            child: u?.avatarUrl != null && u!.avatarUrl!.isNotEmpty
                                ? ZabeatNetworkImage(
                                    imageUrl: u.avatarUrl,
                                    width: 56,
                                    height: 56,
                                    fallbackIcon: Icons.person,
                                  )
                                : const CircleAvatar(
                                    radius: 28,
                                    backgroundColor: ZabeatColors.orangeSoft,
                                    child: Icon(Icons.person, color: ZabeatColors.orangeDark, size: 28),
                                  ),
                          ),
                          Positioned(
                            right: 0,
                            bottom: 0,
                            child: InkWell(
                              onTap: () => _showUploadAvatarDialog(context),
                              child: Container(
                                padding: const EdgeInsets.all(4),
                                decoration: const BoxDecoration(
                                  color: ZabeatColors.orange,
                                  shape: BoxShape.circle,
                                ),
                                child: const Icon(Icons.camera_alt_outlined, size: 12, color: Colors.white),
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: <Widget>[
                            Text(u?.fullName ?? '', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                            const SizedBox(height: 2),
                            Text(
                              <String>[
                                if (u?.email != null && u!.email!.isNotEmpty) u.email!,
                                if (u?.phone != null && u!.phone!.isNotEmpty) u.phone!,
                              ].join(' · '),
                              style: const TextStyle(color: ZabeatColors.textMuted, fontSize: 12),
                            ),
                          ],
                        ),
                      ),
                      IconButton(
                        tooltip: 'Edit Profile',
                        icon: const Icon(Icons.edit_outlined),
                        onPressed: () => _showEditProfileDialog(context),
                      ),
                    ],
                  ),
                  const Divider(height: 22),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: <Widget>[
                      const Text('Account Type', style: TextStyle(fontSize: 12, color: ZabeatColors.textMuted)),
                      Text(
                        humanizeStatus(u?.role ?? 'customer'),
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: <Widget>[
                      const Text('Phone Verification', style: TextStyle(fontSize: 12, color: ZabeatColors.textMuted)),
                      Text(
                        u?.phoneVerified == true ? 'Verified' : 'Not verified',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: u?.phoneVerified == true ? ZabeatColors.emerald : ZabeatColors.textMuted,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: <Widget>[
                      const Text('Member Since', style: TextStyle(fontSize: 12, color: ZabeatColors.textMuted)),
                      Text(
                        formatShortDate(u?.createdAt),
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      onPressed: () => _showChangePasswordDialog(context),
                      icon: const Icon(Icons.lock_outline, size: 18),
                      label: const Text('Change Password'),
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: <Widget>[
              const Text('Saved Addresses', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
              TextButton.icon(
                onPressed: () => _showAddressDialog(context),
                icon: const Icon(Icons.add),
                label: const Text('Add'),
              ),
            ],
          ),
          if (appState.addresses.isEmpty)
            const Card(
              child: Padding(
                padding: EdgeInsets.all(16),
                child: Text('No delivery addresses saved yet.'),
              ),
            )
          else
            ...appState.addresses.map((AddressModel a) => Card(
                  margin: const EdgeInsets.only(bottom: 8),
                  child: ListTile(
                    leading: Icon(a.id == appState.activeAddress?.id ? Icons.radio_button_checked : Icons.radio_button_off),
                    title: Text('${a.label} — ${a.city}'),
                    subtitle: Text('${a.recipientName} · ${a.line1}, ${a.state} ${a.postalCode}'),
                    onTap: () => appState.selectAddress(a.id),
                    trailing: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: <Widget>[
                        IconButton(
                          tooltip: 'Edit Address',
                          icon: const Icon(Icons.edit_outlined, size: 20),
                          onPressed: () => _showAddressDialog(context, existing: a),
                        ),
                        IconButton(
                          tooltip: 'Delete Address',
                          icon: const Icon(Icons.delete_outline, size: 20),
                          onPressed: () => _deleteAddress(context, a),
                        ),
                      ],
                    ),
                  ),
                )),
          const SizedBox(height: 20),
          OutlinedButton.icon(
            onPressed: appState.signOut,
            icon: const Icon(Icons.logout),
            label: const Text('Sign Out'),
          ),
        ],
      ),
    );
  }
}

class _EditProfileDialog extends StatefulWidget {
  const _EditProfileDialog({
    required this.appState,
    required this.user,
    required this.rootContext,
  });

  final ZabeatAppState appState;
  final ZabeatUser user;
  final BuildContext rootContext;

  @override
  State<_EditProfileDialog> createState() => _EditProfileDialogState();
}

class _EditProfileDialogState extends State<_EditProfileDialog> {
  final GlobalKey<FormState> _formKey = GlobalKey<FormState>();
  late final TextEditingController _nameCtrl = TextEditingController(text: widget.user.fullName);
  late final TextEditingController _emailCtrl = TextEditingController(text: widget.user.email ?? '');
  late final TextEditingController _phoneCtrl = TextEditingController(text: widget.user.phone ?? '');
  bool _saving = false;

  @override
  void dispose() {
    _nameCtrl.dispose();
    _emailCtrl.dispose();
    _phoneCtrl.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    setState(() => _saving = true);
    try {
      await widget.appState.updateUserProfile(
        fullName: _nameCtrl.text.trim(),
        email: _emailCtrl.text.trim().isEmpty ? null : _emailCtrl.text.trim(),
        phone: _phoneCtrl.text.trim(),
      );
      if (mounted) Navigator.of(context).pop();
      if (widget.rootContext.mounted) {
        ScaffoldMessenger.of(widget.rootContext).showSnackBar(
          const SnackBar(content: Text('Profile updated.')),
        );
      }
    } catch (e) {
      if (mounted) setState(() => _saving = false);
      if (widget.rootContext.mounted) {
        ScaffoldMessenger.of(widget.rootContext).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Edit Profile'),
      content: SingleChildScrollView(
        child: Form(
          key: _formKey,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              TextFormField(
                controller: _nameCtrl,
                decoration: const InputDecoration(labelText: 'Full Name *'),
                validator: (String? v) => (v ?? '').trim().length < 2 ? 'Enter your full name (min 2 chars)' : null,
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _emailCtrl,
                keyboardType: TextInputType.emailAddress,
                decoration: const InputDecoration(labelText: 'Email Address'),
                validator: (String? v) {
                  final String s = (v ?? '').trim();
                  if (s.isNotEmpty && !RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(s)) {
                    return 'Enter a valid email address';
                  }
                  return null;
                },
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _phoneCtrl,
                keyboardType: TextInputType.phone,
                decoration: const InputDecoration(labelText: 'Phone Number *'),
                validator: (String? v) {
                  final String cleaned = (v ?? '').trim().replaceAll(RegExp(r'[\s()-]'), '');
                  if (!RegExp(r'^\+?[0-9]{7,15}$').hasMatch(cleaned)) {
                    return 'Enter a valid phone number (7–15 digits)';
                  }
                  return null;
                },
              ),
            ],
          ),
        ),
      ),
      actions: <Widget>[
        TextButton(
          onPressed: _saving ? null : () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: _saving ? null : _save,
          child: Text(_saving ? 'Saving...' : 'Save'),
        ),
      ],
    );
  }
}

class _AddressDialog extends StatefulWidget {
  const _AddressDialog({
    required this.appState,
    required this.rootContext,
    this.existing,
  });

  final ZabeatAppState appState;
  final BuildContext rootContext;
  final AddressModel? existing;

  @override
  State<_AddressDialog> createState() => _AddressDialogState();
}

class _AddressDialogState extends State<_AddressDialog> {
  final GlobalKey<FormState> _formKey = GlobalKey<FormState>();
  late final TextEditingController _labelCtrl = TextEditingController(text: widget.existing?.label ?? 'Home');
  late final TextEditingController _recipientCtrl = TextEditingController(
    text: widget.existing?.recipientName ?? widget.appState.user?.fullName ?? '',
  );
  late final TextEditingController _line1Ctrl = TextEditingController(text: widget.existing?.line1 ?? '');
  late final TextEditingController _line2Ctrl = TextEditingController(text: widget.existing?.line2 ?? '');
  late final TextEditingController _landmarkCtrl = TextEditingController(text: widget.existing?.landmark ?? '');
  late final TextEditingController _cityCtrl = TextEditingController(text: widget.existing?.city ?? '');
  late final TextEditingController _stateCtrl = TextEditingController(text: widget.existing?.state ?? '');
  late final TextEditingController _pinCtrl = TextEditingController(text: widget.existing?.postalCode ?? '');
  late String? _selectedState = widget.existing?.state;
  late bool _isDefault = widget.existing?.isDefault ?? widget.appState.addresses.isEmpty;
  bool _saving = false;

  @override
  void dispose() {
    _labelCtrl.dispose();
    _recipientCtrl.dispose();
    _line1Ctrl.dispose();
    _line2Ctrl.dispose();
    _landmarkCtrl.dispose();
    _cityCtrl.dispose();
    _stateCtrl.dispose();
    _pinCtrl.dispose();
    super.dispose();
  }

  Future<void> _pickState() async {
    final String? picked = await showDialog<String>(
      context: context,
      builder: (_) => _SearchableStateDialog(initialState: _selectedState),
    );
    if (picked != null && mounted) {
      setState(() {
        _selectedState = picked;
        _stateCtrl.text = picked;
      });
    }
  }

  Future<void> _save() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    setState(() => _saving = true);
    try {
      final AddressModel? existing = widget.existing;
      if (existing != null) {
        await widget.appState.api.updateAddress(
          existing.id,
          label: _labelCtrl.text.trim(),
          recipientName: _recipientCtrl.text.trim(),
          line1: _line1Ctrl.text.trim(),
          line2: _line2Ctrl.text.trim(),
          landmark: _landmarkCtrl.text.trim(),
          city: _cityCtrl.text.trim(),
          state: _stateCtrl.text.trim(),
          postalCode: _pinCtrl.text.trim(),
          isDefault: _isDefault,
        );
      } else {
        await widget.appState.api.addAddress(
          label: _labelCtrl.text.trim(),
          recipientName: _recipientCtrl.text.trim(),
          line1: _line1Ctrl.text.trim(),
          line2: _line2Ctrl.text.trim(),
          landmark: _landmarkCtrl.text.trim(),
          city: _cityCtrl.text.trim(),
          state: _stateCtrl.text.trim(),
          postalCode: _pinCtrl.text.trim(),
          isDefault: _isDefault,
        );
      }
      await widget.appState.refreshAddresses();
      if (mounted) Navigator.of(context).pop();
    } catch (e) {
      if (mounted) setState(() => _saving = false);
      if (widget.rootContext.mounted) {
        ScaffoldMessenger.of(widget.rootContext).showSnackBar(
          SnackBar(content: Text(e.toString())),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final bool isEditing = widget.existing != null;
    return AlertDialog(
      title: Text(isEditing ? 'Edit Delivery Address' : 'Add Delivery Address'),
      content: SingleChildScrollView(
        child: Form(
          key: _formKey,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              TextFormField(
                controller: _labelCtrl,
                decoration: const InputDecoration(labelText: 'Label (Home/Work)'),
                validator: (String? v) => (v ?? '').trim().isEmpty ? 'Required' : null,
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _recipientCtrl,
                decoration: const InputDecoration(labelText: 'Recipient Name'),
                validator: (String? v) => (v ?? '').trim().length < 2 ? 'Enter recipient name' : null,
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _line1Ctrl,
                decoration: const InputDecoration(labelText: 'House No. / Building'),
                validator: (String? v) => (v ?? '').trim().length < 3 ? 'Enter house/street address' : null,
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _line2Ctrl,
                decoration: const InputDecoration(labelText: 'Street / Area (Optional)'),
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _landmarkCtrl,
                decoration: const InputDecoration(labelText: 'Landmark / Delivery Instructions (Optional)'),
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _cityCtrl,
                decoration: const InputDecoration(labelText: 'City'),
                validator: (String? v) => (v ?? '').trim().length < 2 ? 'Enter city' : null,
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _stateCtrl,
                readOnly: true,
                onTap: _saving ? null : _pickState,
                decoration: const InputDecoration(
                  labelText: 'State / Union Territory',
                  hintText: 'Tap to search & select state',
                  suffixIcon: Icon(Icons.arrow_drop_down),
                ),
                validator: (String? v) => (v == null || v.trim().isEmpty) ? 'Select a state' : null,
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _pinCtrl,
                keyboardType: TextInputType.number,
                maxLength: 10,
                decoration: const InputDecoration(labelText: 'Postal Code', counterText: ''),
                validator: (String? v) => (v ?? '').trim().length < 3 ? 'Enter postal code' : null,
              ),
              const SizedBox(height: 6),
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                value: _isDefault,
                onChanged: _saving ? null : (bool? v) => setState(() => _isDefault = v ?? false),
                title: const Text('Set as default address', style: TextStyle(fontSize: 13)),
              ),
            ],
          ),
        ),
      ),
      actions: <Widget>[
        TextButton(
          onPressed: _saving ? null : () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: _saving ? null : _save,
          child: Text(_saving ? 'Saving...' : 'Save'),
        ),
      ],
    );
  }
}

class _SearchableStateDialog extends StatefulWidget {
  const _SearchableStateDialog({this.initialState});
  final String? initialState;

  @override
  State<_SearchableStateDialog> createState() => _SearchableStateDialogState();
}

class _SearchableStateDialogState extends State<_SearchableStateDialog> {
  final TextEditingController _searchCtrl = TextEditingController();
  String _query = '';

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final List<String> filtered = kIndianStatesAndUTs
        .where((String s) => s.toLowerCase().contains(_query.trim().toLowerCase()))
        .toList();

    return AlertDialog(
      title: const Text('Select State / UT'),
      content: SizedBox(
        width: 340,
        height: 360,
        child: Column(
          children: <Widget>[
            TextField(
              controller: _searchCtrl,
              autofocus: true,
              decoration: InputDecoration(
                hintText: 'Search state...',
                prefixIcon: const Icon(Icons.search),
                suffixIcon: _query.isNotEmpty
                    ? IconButton(
                        icon: const Icon(Icons.clear),
                        onPressed: () {
                          _searchCtrl.clear();
                          setState(() => _query = '');
                        },
                      )
                    : null,
              ),
              onChanged: (String v) => setState(() => _query = v),
            ),
            const SizedBox(height: 10),
            Expanded(
              child: filtered.isEmpty
                  ? const Center(child: Text('No matching state found'))
                  : ListView.builder(
                      itemCount: filtered.length,
                      itemBuilder: (_, int idx) {
                        final String stateName = filtered[idx];
                        final bool selected = stateName == widget.initialState;
                        return ListTile(
                          dense: true,
                          title: Text(stateName),
                          trailing: selected ? const Icon(Icons.check, size: 18) : null,
                          onTap: () => Navigator.of(context).pop(stateName),
                        );
                      },
                    ),
            ),
          ],
        ),
      ),
      actions: <Widget>[
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
      ],
    );
  }
}

class _ChangePasswordDialog extends StatefulWidget {
  const _ChangePasswordDialog({required this.appState, required this.rootContext});
  final ZabeatAppState appState;
  final BuildContext rootContext;

  @override
  State<_ChangePasswordDialog> createState() => _ChangePasswordDialogState();
}

class _ChangePasswordDialogState extends State<_ChangePasswordDialog> {
  final GlobalKey<FormState> _formKey = GlobalKey<FormState>();
  final TextEditingController _currentCtrl = TextEditingController();
  final TextEditingController _otpCtrl = TextEditingController();
  final TextEditingController _newCtrl = TextEditingController();
  final TextEditingController _confirmCtrl = TextEditingController();

  bool _saving = false;
  bool _sendingOtp = false;
  bool _useEmailOtp = false;
  Timer? _cooldownTimer;
  int _otpCooldown = 0;
  String? _info;
  String? _error;

  @override
  void initState() {
    super.initState();
    final ZabeatUser? u = widget.appState.user;
    _useEmailOtp = (u?.phone == null || u!.phone!.isEmpty) && (u?.email != null && u!.email!.isNotEmpty);
  }

  @override
  void dispose() {
    _cooldownTimer?.cancel();
    _currentCtrl.dispose();
    _otpCtrl.dispose();
    _newCtrl.dispose();
    _confirmCtrl.dispose();
    super.dispose();
  }

  String? get _selectedDestination {
    final ZabeatUser? u = widget.appState.user;
    if (_useEmailOtp && u?.email != null && u!.email!.isNotEmpty) return u.email;
    if (u?.phone != null && u!.phone!.isNotEmpty) return u.phone;
    return u?.email;
  }

  void _startCooldown([int seconds = 30]) {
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

  Future<void> _sendOtp() async {
    final String? dest = _selectedDestination;
    if (dest == null || dest.isEmpty) {
      setState(() => _error = 'Add an email or phone number to your profile first.');
      return;
    }
    setState(() {
      _sendingOtp = true;
      _error = null;
      _info = null;
    });
    try {
      await widget.appState.api.requestOtp(destination: dest, purpose: 'password_reset');
      _startCooldown(30);
      if (mounted) {
        setState(() => _info = '6-digit verification OTP sent to $dest.');
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _sendingOtp = false);
    }
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    final String? dest = _selectedDestination;
    if (dest == null || dest.isEmpty) {
      setState(() => _error = 'No verified email or phone number available.');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.appState.changeUserPassword(
        currentPassword: _currentCtrl.text,
        newPassword: _newCtrl.text,
        destination: dest,
        otpCode: _otpCtrl.text.trim(),
      );
      if (mounted) Navigator.of(context).pop();
      if (widget.rootContext.mounted) {
        ScaffoldMessenger.of(widget.rootContext).showSnackBar(
          const SnackBar(content: Text('Password updated with OTP verification.')),
        );
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = e.toString();
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final ZabeatUser? u = widget.appState.user;
    final bool hasPhone = u?.phone != null && u!.phone!.isNotEmpty;
    final bool hasEmail = u?.email != null && u!.email!.isNotEmpty;

    return AlertDialog(
      title: const Text('Change Password'),
      content: SingleChildScrollView(
        child: Form(
          key: _formKey,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              const Text(
                'Verify with an Email or Phone OTP before updating your password.',
                style: TextStyle(fontSize: 12, color: ZabeatColors.textMuted),
              ),
              const SizedBox(height: 10),
              if (hasPhone || hasEmail)
                Wrap(
                  spacing: 8,
                  children: <Widget>[
                    if (hasPhone)
                      ChoiceChip(
                        label: const Text('Phone OTP'),
                        selected: !_useEmailOtp,
                        onSelected: _saving ? null : (_) => setState(() => _useEmailOtp = false),
                      ),
                    if (hasEmail)
                      ChoiceChip(
                        label: const Text('Email OTP'),
                        selected: _useEmailOtp,
                        onSelected: _saving ? null : (_) => setState(() => _useEmailOtp = true),
                      ),
                  ],
                ),
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: (_sendingOtp || _saving || _otpCooldown > 0) ? null : _sendOtp,
                icon: const Icon(Icons.sms_outlined, size: 18),
                label: Text(
                  _otpCooldown > 0 ? 'Resend OTP in ${_otpCooldown}s' : 'Send Verification OTP',
                ),
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _otpCtrl,
                keyboardType: TextInputType.number,
                maxLength: 6,
                decoration: const InputDecoration(
                  labelText: '6-Digit OTP',
                  counterText: '',
                ),
                validator: (String? v) =>
                    RegExp(r'^\d{6}$').hasMatch((v ?? '').trim()) ? null : 'Enter the 6-digit OTP',
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _currentCtrl,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'Current Password'),
                validator: (String? v) => (v ?? '').isEmpty ? 'Enter your current password' : null,
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _newCtrl,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'New Password'),
                validator: (String? v) {
                  final String s = v ?? '';
                  if (s.length < 8 || s.length > 128) return 'Password must be 8–128 characters';
                  if (!RegExp(r'[A-Za-z]').hasMatch(s) || !RegExp(r'[0-9]').hasMatch(s)) {
                    return 'Include at least one letter and one number';
                  }
                  return null;
                },
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _confirmCtrl,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'Confirm New Password'),
                validator: (String? v) {
                  if (v != _newCtrl.text) return 'Passwords do not match';
                  return null;
                },
              ),
              if (_info != null) ...<Widget>[
                const SizedBox(height: 8),
                Text(_info!, style: const TextStyle(color: ZabeatColors.emerald, fontSize: 12)),
              ],
              if (_error != null) ...<Widget>[
                const SizedBox(height: 8),
                Text(_error!, style: const TextStyle(color: ZabeatColors.danger, fontSize: 12)),
              ],
            ],
          ),
        ),
      ),
      actions: <Widget>[
        TextButton(
          onPressed: _saving ? null : () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: _saving ? null : _submit,
          child: Text(_saving ? 'Updating...' : 'Update'),
        ),
      ],
    );
  }
}

class _UploadAvatarDialog extends StatefulWidget {
  const _UploadAvatarDialog({required this.appState, required this.rootContext});
  final ZabeatAppState appState;
  final BuildContext rootContext;

  @override
  State<_UploadAvatarDialog> createState() => _UploadAvatarDialogState();
}

class _UploadAvatarDialogState extends State<_UploadAvatarDialog> {
  final TextEditingController _pathCtrl = TextEditingController();
  bool _uploading = false;
  String? _error;

  @override
  void dispose() {
    _pathCtrl.dispose();
    super.dispose();
  }

  Future<void> _uploadFromPath() async {
    final String rawPath = _pathCtrl.text.trim();
    if (rawPath.isEmpty) {
      setState(() => _error = 'Enter a local PNG, JPG, or WebP image file path.');
      return;
    }
    setState(() {
      _uploading = true;
      _error = null;
    });
    try {
      final File file = File(rawPath);
      if (!await file.exists()) {
        throw Exception('File not found at that path.');
      }
      final List<int> bytes = await file.readAsBytes();
      final String lower = rawPath.toLowerCase();
      final String mimeType = lower.endsWith('.png')
          ? 'image/png'
          : lower.endsWith('.webp')
              ? 'image/webp'
              : 'image/jpeg';
      final String fileName = rawPath.split(RegExp(r'[/\\]')).last;
      final String url = await widget.appState.api.uploadAvatar(
        fileName: fileName,
        mimeType: mimeType,
        base64Data: base64Encode(bytes),
      );
      await widget.appState.updateUserProfile(avatarUrl: url);
      if (mounted) Navigator.of(context).pop();
      if (widget.rootContext.mounted) {
        ScaffoldMessenger.of(widget.rootContext).showSnackBar(
          const SnackBar(content: Text('Profile picture updated.')),
        );
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _uploading = false;
          _error = e.toString();
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Update Profile Picture'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          TextField(
            controller: _pathCtrl,
            decoration: const InputDecoration(
              labelText: 'Image File Path (PNG / JPG / WebP)',
              hintText: '/storage/emulated/0/Download/avatar.jpg',
            ),
          ),
          if (_error != null) ...<Widget>[
            const SizedBox(height: 8),
            Text(_error!, style: const TextStyle(color: ZabeatColors.danger, fontSize: 12)),
          ],
        ],
      ),
      actions: <Widget>[
        TextButton(
          onPressed: _uploading ? null : () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: _uploading ? null : _uploadFromPath,
          child: Text(_uploading ? 'Uploading...' : 'Upload'),
        ),
      ],
    );
  }
}
