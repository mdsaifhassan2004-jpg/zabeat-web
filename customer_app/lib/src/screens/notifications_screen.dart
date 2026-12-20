import 'package:material_ui/material_ui.dart';

import '../core/formatters.dart';
import '../models/models.dart';
import '../state/app_state.dart';
import '../widgets/common_widgets.dart';

class NotificationsScreen extends StatelessWidget {
  const NotificationsScreen({super.key, required this.appState});
  final ZabeatAppState appState;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Notifications'),
        actions: <Widget>[
          TextButton(
            onPressed: () async {
              await appState.api.markAllNotificationsRead();
              await appState.refreshNotifications();
            },
            child: const Text('Mark all read'),
          ),
        ],
      ),
      body: appState.notifications.isEmpty
          ? const EmptyStateView(
              icon: Icons.notifications_none,
              title: 'All caught up',
              subtitle: 'Order updates and special offers appear here.',
            )
          : ListView.separated(
              padding: const EdgeInsets.all(16),
              itemCount: appState.notifications.length,
              separatorBuilder: (_, __) => const SizedBox(height: 8),
              itemBuilder: (_, int idx) {
                final NotificationModel n = appState.notifications[idx];
                return Card(
                  child: ListTile(
                    leading: Icon(n.isRead ? Icons.notifications_none : Icons.notifications_active),
                    title: Text(n.title, style: TextStyle(fontWeight: n.isRead ? FontWeight.w500 : FontWeight.w800)),
                    subtitle: Text('${n.body}\n${formatShortDate(n.createdAt)}'),
                    isThreeLine: true,
                  ),
                );
              },
            ),
    );
  }
}
