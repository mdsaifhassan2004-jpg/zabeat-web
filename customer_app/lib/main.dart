import 'package:material_ui/material_ui.dart';

import 'src/core/theme.dart';
import 'src/screens/auth_screen.dart';
import 'src/screens/main_shell.dart';
import 'src/state/app_state.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(ZabeatApp(appState: ZabeatAppState()..restoreSession()));
}

class ZabeatApp extends StatelessWidget {
  const ZabeatApp({super.key, required this.appState});
  final ZabeatAppState appState;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: appState,
      builder: (BuildContext context, _) {
        return MaterialApp(
          title: 'Zabeat',
          debugShowCheckedModeBanner: false,
          theme: buildZabeatTheme(),
          home: appState.initializing
              ? const Scaffold(
                  body: Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: <Widget>[
                        CircularProgressIndicator(),
                        SizedBox(height: 12),
                        Text('Restoring Zabeat session...'),
                      ],
                    ),
                  ),
                )
              : appState.isAuthenticated
                  ? MainShell(appState: appState)
                  : AuthScreen(appState: appState),
        );
      },
    );
  }
}
