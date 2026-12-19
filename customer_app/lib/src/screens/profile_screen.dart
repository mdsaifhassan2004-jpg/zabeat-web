import 'package:flutter/material.dart';

import '../core/config.dart';
import '../models/models.dart';
import '../state/app_state.dart';

class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key, required this.appState});
  final ZabeatAppState appState;

  Future<void> _showAddAddressDialog(BuildContext context) async {
    final TextEditingController labelCtrl = TextEditingController(text: 'Home');
    final TextEditingController line1Ctrl = TextEditingController();
    final TextEditingController cityCtrl = TextEditingController();
    final TextEditingController stateCtrl = TextEditingController();
    final TextEditingController pinCtrl = TextEditingController();

    await showDialog<void>(
      context: context,
      builder: (BuildContext ctx) => AlertDialog(
        title: const Text('Add Delivery Address'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              TextField(controller: labelCtrl, decoration: const InputDecoration(labelText: 'Label (Home/Work)')),
              const SizedBox(height: 8),
              TextField(controller: line1Ctrl, decoration: const InputDecoration(labelText: 'Address Line 1')),
              const SizedBox(height: 8),
              TextField(controller: cityCtrl, decoration: const InputDecoration(labelText: 'City')),
              const SizedBox(height: 8),
              TextField(controller: stateCtrl, decoration: const InputDecoration(labelText: 'State')),
              const SizedBox(height: 8),
              TextField(controller: pinCtrl, decoration: const InputDecoration(labelText: 'Postal Code')),
            ],
          ),
        ),
        actions: <Widget>[
          TextButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              Navigator.of(ctx).pop();
              try {
                await appState.api.addAddress(
                  label: labelCtrl.text.trim(),
                  recipientName: appState.user?.fullName ?? 'Customer',
                  line1: line1Ctrl.text.trim(),
                  city: cityCtrl.text.trim(),
                  state: stateCtrl.text.trim(),
                  postalCode: pinCtrl.text.trim(),
                );
                await appState.refreshAddresses();
              } catch (e) {
                if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
              }
            },
            child: const Text('Save'),
          ),
        ],
      ),
    );
    labelCtrl.dispose();
    line1Ctrl.dispose();
    cityCtrl.dispose();
    stateCtrl.dispose();
    pinCtrl.dispose();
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
            child: ListTile(
              leading: const CircleAvatar(child: Icon(Icons.person)),
              title: Text(u?.fullName ?? '', style: const TextStyle(fontWeight: FontWeight.w800)),
              subtitle: Text('${u?.email ?? u?.phone ?? ''}\nAPI: ${ZabeatConfig.apiBaseUrl}'),
              isThreeLine: true,
            ),
          ),
          const SizedBox(height: 16),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: <Widget>[
              const Text('Saved Addresses', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
              TextButton.icon(
                onPressed: () => _showAddAddressDialog(context),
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
                    subtitle: Text('${a.line1}, ${a.state} ${a.postalCode}'),
                    onTap: () => appState.selectAddress(a.id),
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
