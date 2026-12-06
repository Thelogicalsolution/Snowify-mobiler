/**
 * @format
 */

import { AppRegistry } from 'react-native';
import { name as appName } from './app.json';
import { installCrashHandlers, createGuardedRoot } from './CrashGuard';

installCrashHandlers();

// App is loaded lazily so an error while it starts up is caught and shown by
// the crash screen instead of leaving a blank screen.
AppRegistry.registerComponent(appName, () =>
  createGuardedRoot(() => require('./App').default),
);