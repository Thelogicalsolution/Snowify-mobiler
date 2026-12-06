import React from 'react';
import {
  Modal,
  NativeModules,
  Platform,
  ScrollView,
  StatusBar,
  Text,
  ToastAndroid,
  TouchableOpacity,
  View,
} from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import ReactNativeBlobUtil from 'react-native-blob-util';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getDebugLogs, logDebug } from './DebugLog';

type Report = {
  title: string;
  summary: string;
  body: string;
  fromFile?: boolean;
  logcat?: Promise<string>;
};

const BG = '#0B0B0F';
const CARD = '#17171D';
const BORDER = '#252530';
const ACCENT = '#A855F7';
const TEXT_DIM = '#8A8A9A';
const SESSION_KEYS = ['snowify_session', 'snowify_session_position'];
const PENDING_FILE = 'crash_pending.txt';
const REPORT_HEADER = '=== CRASH REPORT ===';
const MAX_POPUPS = 8;

// ---- reports waiting to be shown ----
let listener: ((r: Report) => void) | null = null;
let queued: Report[] = [];
let lastKey = '';
let lastAt = 0;
let popupCount = 0;

function publish(r: Report) {
  const now = Date.now();
  if (r.summary === lastKey && now - lastAt < 5000) return;
  lastKey = r.summary;
  lastAt = now;
  if (popupCount >= MAX_POPUPS) return;
  popupCount++;
  if (listener) listener(r);
  else queued.push(r);
}

function deviceInfo(): string {
  const c: any = (Platform as any).constants ?? {};
  const maker = c.Manufacturer ?? c.Brand ?? 'unknown';
  return `${maker} ${c.Model ?? ''}, Android ${c.Release ?? '?'} (API ${Platform.Version})`;
}

function errorText(e: any): { summary: string; detail: string } {
  if (e && typeof e === 'object') {
    const name = typeof e.name === 'string' ? e.name : 'Error';
    const message = typeof e.message === 'string' ? e.message : String(e);
    const stack = typeof e.stack === 'string' ? e.stack : '';
    return { summary: `${name}: ${message}`, detail: stack.slice(0, 5000) };
  }
  return { summary: String(e), detail: '' };
}

// Starts reading the phone's system log (this app's lines) right away. Never rejects.
function fetchLogcat(lines: number): Promise<string> {
  const mod = (NativeModules as any).SnowifyLogs;
  if (!mod || typeof mod.getLogcat !== 'function') {
    return Promise.resolve('(the phone log is not available in this build)');
  }
  const timeout = new Promise<string>(resolve => {
    setTimeout(() => resolve('(reading the phone log timed out)'), 5000);
  });
  const read = Promise.resolve(mod.getLogcat(lines))
    .then((t: any) => String(t))
    .catch((e: any) => `(could not read the phone log: ${e?.message ?? e})`);
  return Promise.race([read, timeout]);
}

function buildJsReport(kind: string, error: any, extra: string = ''): Report {
  const { summary, detail } = errorText(error);
  const logs = getDebugLogs().split('\n').slice(-40).join('\n');
  const body =
    `${REPORT_HEADER}\nSummary: ${summary}\nType: ${kind}\nTime: ${new Date().toISOString()}\nDevice: ${deviceInfo()}\n\n` +
    `${detail}\n` +
    (extra ? `\n${extra}\n` : '') +
    `\n--- Recent debug log (in-app) ---\n${logs}\n`;
  return { title: 'Snowify hit a problem', summary, body, logcat: fetchLogcat(250) };
}

// ---- crashes from the last run (written by CrashLog.kt) ----
function pendingPath(): string {
  return `${ReactNativeBlobUtil.fs.dirs.DocumentDir}/${PENDING_FILE}`;
}

async function removePendingNativeCrash(): Promise<void> {
  try {
    const path = pendingPath();
    if (await ReactNativeBlobUtil.fs.exists(path)) {
      await ReactNativeBlobUtil.fs.unlink(path);
    }
  } catch {
    // nothing to clean up
  }
}

async function readPendingNativeCrash(): Promise<Report | null> {
  try {
    const path = pendingPath();
    if (!(await ReactNativeBlobUtil.fs.exists(path))) return null;
    const text = String(await ReactNativeBlobUtil.fs.readFile(path, 'utf8')).trim();
    if (!text) {
      await removePendingNativeCrash();
      return null;
    }
    const count = text.split(REPORT_HEADER).length - 1;
    const m = /^Summary: (.*)$/m.exec(text);
    logDebug(`Crash report from the last run found (${count})`);
    return {
      title: count > 1 ? `Snowify closed unexpectedly (${count} times)` : 'Snowify closed unexpectedly last time',
      summary: m ? m[1] : 'The app stopped unexpectedly.',
      body: text,
      fromFile: true,
    };
  } catch {
    return null;
  }
}

// ---- handlers for errors that do not happen while drawing ----
let installed = false;

export function installCrashHandlers() {
  if (installed) return;
  installed = true;
  try {
    const EU = (globalThis as any).ErrorUtils;
    if (EU && typeof EU.setGlobalHandler === 'function') {
      const previous = typeof EU.getGlobalHandler === 'function' ? EU.getGlobalHandler() : null;
      EU.setGlobalHandler((error: any, isFatal?: boolean) => {
        try {
          logDebug(`${isFatal ? 'Fatal' : 'Uncaught'} JS error: ${error?.message ?? error}`);
          publish(buildJsReport(isFatal ? 'Fatal JS error (caught, app kept running)' : 'JS error', error));
        } catch {
          // the handler itself must never throw
        }
        if (__DEV__ && typeof previous === 'function') previous(error, isFatal);
      });
    }
  } catch {
    // ignore
  }
  try {
    // React Native only tracks unhandled promise rejections in development builds.
    const H = (globalThis as any).HermesInternal;
    if (!__DEV__ && H && typeof H.enablePromiseRejectionTracker === 'function') {
      H.enablePromiseRejectionTracker({
        allRejections: true,
        onUnhandled: (_id: number, rejection: any) => {
          logDebug(`Unhandled promise rejection: ${rejection?.message ?? rejection}`);
        },
        onHandled: () => {},
      });
    }
  } catch {
    // ignore
  }
}

// ---- screens ----
async function clearSavedPlayback() {
  for (const key of SESSION_KEYS) {
    try {
      await AsyncStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
  logDebug('Crash screen: saved playback session cleared');
  ToastAndroid.show('Saved playback cleared', ToastAndroid.SHORT);
}

function Btn({ label, onPress, primary }: { label: string; onPress: () => void; primary?: boolean }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={{
        paddingVertical: 10,
        paddingHorizontal: 14,
        borderRadius: 10,
        marginRight: 8,
        marginBottom: 8,
        backgroundColor: primary ? ACCENT : BG,
        borderWidth: 1,
        borderColor: primary ? ACCENT : BORDER,
      }}
    >
      <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '600' }}>{label}</Text>
    </TouchableOpacity>
  );
}

function ReportView({
  report,
  primaryLabel,
  onPrimary,
}: {
  report: Report;
  primaryLabel: string;
  onPrimary: () => void;
}) {
  const [showDetails, setShowDetails] = React.useState(false);
  const [phoneLog, setPhoneLog] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    setPhoneLog(null);
    if (report.logcat) {
      report.logcat.then(t => {
        if (!cancelled) setPhoneLog(t);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [report]);

  const phoneSection = report.logcat
    ? `\n--- Phone log (logcat, this app's lines) ---\n${phoneLog ?? '(loading...)'}\n`
    : '';
  const fullBody = report.body + phoneSection;

  return (
    <View
      style={{
        backgroundColor: CARD,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: BORDER,
        padding: 16,
        maxHeight: '92%',
      }}
    >
      <Text style={{ color: '#FFFFFF', fontSize: 18, fontWeight: '700' }}>{report.title}</Text>
      <Text style={{ color: TEXT_DIM, fontSize: 14, marginTop: 8 }} numberOfLines={showDetails ? undefined : 4}>
        {report.summary}
      </Text>
      {showDetails ? (
        <ScrollView
          nestedScrollEnabled
          style={{
            marginTop: 12,
            maxHeight: 320,
            backgroundColor: BG,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: BORDER,
          }}
          contentContainerStyle={{ padding: 10 }}
        >
          <Text selectable style={{ color: '#D0D0DA', fontSize: 11, fontFamily: 'monospace' }}>
            {fullBody}
          </Text>
        </ScrollView>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 14 }}>
        <Btn label={showDetails ? 'Hide details' : 'Show details'} onPress={() => setShowDetails(v => !v)} />
        <Btn
          label="Copy report"
          onPress={() => {
            Clipboard.setString(fullBody);
            ToastAndroid.show('Report copied', ToastAndroid.SHORT);
          }}
        />
        <Btn label="Clear saved playback" onPress={clearSavedPlayback} />
        <Btn label={primaryLabel} onPress={onPrimary} primary />
      </View>
      <Text style={{ color: TEXT_DIM, fontSize: 12 }}>
        Clear saved playback forgets the queue and position stored on this phone. Try it if the app keeps
        crashing when it opens.
      </Text>
    </View>
  );
}

function Popup({ report, onClose }: { report: Report; onClose: () => void }) {
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'center', padding: 16 }}>
        <ReportView report={report} primaryLabel="Dismiss" onPrimary={onClose} />
      </View>
    </Modal>
  );
}

type BoundaryState = { failed: boolean; error: any; report: Report | null };

class Boundary extends React.Component<{ children: React.ReactNode; onRetry: () => void }, BoundaryState> {
  state: BoundaryState = { failed: false, error: null, report: null };

  static getDerivedStateFromError(error: any): Partial<BoundaryState> {
    return { failed: true, error };
  }

  componentDidCatch(error: any, info: React.ErrorInfo) {
    const stack = (info?.componentStack ?? '').split('\n').slice(0, 12).join('\n');
    logDebug(`Screen crashed while drawing: ${error?.message ?? error}`);
    this.setState({
      report: buildJsReport(
        'Screen crash (error while drawing)',
        error,
        stack ? `Component stack:\n${stack}` : '',
      ),
    });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const report: Report = this.state.report ?? {
      title: 'Snowify hit a problem',
      summary: errorText(this.state.error).summary,
      body: 'Collecting details...',
    };
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: BG,
          justifyContent: 'center',
          padding: 16,
          paddingTop: (StatusBar.currentHeight ?? 24) + 16,
          paddingBottom: 32,
        }}
      >
        <ReportView report={report} primaryLabel="Try again" onPrimary={this.props.onRetry} />
      </View>
    );
  }
}

function AppLoader({ loadApp }: { loadApp: () => React.ComponentType<any> }) {
  // Loading App here means an error while it starts up is caught by the Boundary.
  const AppComponent = React.useMemo(() => loadApp(), [loadApp]);
  return <AppComponent />;
}

export function createGuardedRoot(loadApp: () => React.ComponentType<any>) {
  return function GuardedRoot() {
    const [reports, setReports] = React.useState<Report[]>([]);
    const [attempt, setAttempt] = React.useState(0);

    React.useEffect(() => {
      let cancelled = false;
      listener = r => setReports(prev => [...prev, r]);
      if (queued.length > 0) {
        const waiting = queued;
        queued = [];
        setReports(prev => [...prev, ...waiting]);
      }
      readPendingNativeCrash().then(r => {
        if (r && !cancelled) setReports(prev => [r, ...prev]);
      });
      return () => {
        cancelled = true;
        listener = null;
      };
    }, []);

    function closeFirst() {
      const first = reports[0];
      if (first && first.fromFile) removePendingNativeCrash();
      setReports(prev => prev.slice(1));
    }

    return (
      <>
        <Boundary key={attempt} onRetry={() => setAttempt(n => n + 1)}>
          <AppLoader loadApp={loadApp} />
        </Boundary>
        {reports.length > 0 ? (
          <Popup key={`${reports.length}-${reports[0].summary}`} report={reports[0]} onClose={closeFirst} />
        ) : null}
      </>
    );
  };
}