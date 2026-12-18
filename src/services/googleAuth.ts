import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import {
  FirebaseAuthentication,
  type User as NativeFirebaseUser,
} from '@capacitor-firebase/authentication';
import { GoogleUserProfile } from '../types/app';
import { nativeGetFirebaseAuthDiagnostics } from '../utils/capacitorBridge';
import {
  getFirebaseAppSafe,
  getFirebaseConfigDiagnostics,
  initFirebaseConfig,
  isFirebaseWebConfigured,
} from './firebaseConfig';

const PROFILE_STORAGE_KEY = 'vl_google_profile_v1';
const TOKEN_STORAGE_KEY = 'vl_google_access_token_v1';
const TOKEN_EXPIRY_KEY = 'vl_google_token_expiry_v1';

const SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
];

let cachedCurrentProfile: GoogleUserProfile | null = null;

export function isFirebaseAuthConfigured(): boolean {
  return isFirebaseWebConfigured();
}

export function saveGoogleProfile(profile: GoogleUserProfile | null) {
  cachedCurrentProfile = profile;
  try {
    if (!profile) {
      localStorage.removeItem(PROFILE_STORAGE_KEY);
      return;
    }
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage restriction on fresh WebView
  }
}

export function getStoredGoogleProfile(): GoogleUserProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as GoogleUserProfile) : null;
  } catch {
    return null;
  }
}

export function getSavedGoogleProfile(): GoogleUserProfile | null {
  return cachedCurrentProfile || getStoredGoogleProfile();
}

export function getCurrentGoogleUser(): GoogleUserProfile | null {
  return cachedCurrentProfile || getStoredGoogleProfile();
}

function toProfile(user: NativeFirebaseUser): GoogleUserProfile {
  return {
    uid: user.uid || user.email || `google-${Date.now()}`,
    displayName: user.displayName || 'Trần Vĩ Lương',
    email: user.email || '',
    photoURL: user.photoUrl || undefined,
    signedInAt: new Date().toISOString(),
  };
}

export function profileFromFirebaseUser(user: NativeFirebaseUser | GoogleUserProfile): GoogleUserProfile {
  if ('signedInAt' in user && typeof user.signedInAt === 'string') {
    return user;
  }
  return toProfile(user as NativeFirebaseUser);
}

/**
 * Single unified Google Auth state initializer using @capacitor-firebase/authentication:
 * - On Android APK: uses native Android FirebaseAuth via Capacitor plugin ONLY (never runs a competing Web SDK auth instance).
 * - On Web: initializes Firebase Web App from build-time VITE_FIREBASE_* or saved Settings config first, then delegates to Capacitor's FirebaseAuthentication web bridge.
 */
export function initGoogleAuth(
  onUser: (profile: GoogleUserProfile, token: string | null) => void,
  onTokenCheck?: () => void
): () => void {
  let cancelled = false;
  let listenerHandle: PluginListenerHandle | null = null;

  const bootstrap = async () => {
    try {
      if (!Capacitor.isNativePlatform()) {
        await initFirebaseConfig();
        const app = getFirebaseAppSafe();
        if (!app) {
          onTokenCheck?.();
          return;
        }
      } else if (!Capacitor.isPluginAvailable('FirebaseAuthentication')) {
        onTokenCheck?.();
        return;
      }

      const current = await FirebaseAuthentication.getCurrentUser().catch(() => null);
      if (cancelled) return;
      if (current?.user) {
        const profile = toProfile(current.user);
        saveGoogleProfile(profile);
        onUser(profile, getGoogleAccessToken());
      }
      onTokenCheck?.();

      listenerHandle = await FirebaseAuthentication.addListener('authStateChange', (change) => {
        if (cancelled) return;
        if (change?.user) {
          const profile = toProfile(change.user);
          saveGoogleProfile(profile);
          onUser(profile, getGoogleAccessToken());
        } else {
          // Clear both the in-memory and persisted profile when Firebase reports sign-out.
          saveGoogleProfile(null);
          saveGoogleAccessToken(null);
        }
        onTokenCheck?.();
      });
    } catch {
      if (!cancelled) {
        onTokenCheck?.();
      }
    }
  };

  void bootstrap();

  return () => {
    cancelled = true;
    if (listenerHandle) {
      void listenerHandle.remove().catch(() => {});
      listenerHandle = null;
    }
  };
}

export function getGoogleAccessToken(): string | null {
  try {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY);
    const expiry = Number(localStorage.getItem(TOKEN_EXPIRY_KEY) || '0');
    if (!token) return null;
    if (expiry && Date.now() > expiry) {
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

export function saveGoogleAccessToken(token: string | null, expiresInSeconds = 3500) {
  try {
    if (!token) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      localStorage.removeItem(TOKEN_EXPIRY_KEY);
      return;
    }
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
    localStorage.setItem(TOKEN_EXPIRY_KEY, String(Date.now() + expiresInSeconds * 1000));
  } catch {
    // Ignore storage failure
  }
}

function formatGoogleSignInError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err || '');
  const code = (err as { code?: string })?.code || '';
  const lower = `${code} ${raw}`.toLowerCase();

  if (lower.includes('not implemented')) {
    return new Error(
      'Plugin FirebaseAuthentication chưa được nạp trong APK. Kiểm tra plugin 9.x tương thích Capacitor 9, chạy npm install rồi npx cap sync android và build lại APK.'
    );
  }
  if (lower.includes('credential_not_available') || lower.includes('no credentials available')) {
    return new Error(
      'Android không tìm thấy thông tin đăng nhập Google khả dụng. Hãy kiểm tra tài khoản Google đã được thêm vào máy, Google Play services/Google Play system đã cập nhật và thử lại.'
    );
  }
  if (
    lower.includes('default firebaseapp is not initialized') ||
    lower.includes('default_web_client_id') ||
    lower.includes('resources$notfoundexception')
  ) {
    return new Error(
      'Thiếu tệp android/app/google-services.json hoặc thiếu Web Client ID (default_web_client_id) cho package com.viluong.ai.business.'
    );
  }
  if (lower.includes('cancel') || lower.includes('12501') || lower.includes('popup-closed-by-user')) {
    return new Error('Anh đã đóng hoặc hủy màn hình chọn tài khoản Google. Bấm lại nút Google để đăng nhập.');
  }
  if (/(^|\b)(16|api_not_connected|api not connected)(\b|:)/i.test(lower)) {
    return new Error('Google Sign-In trả mã 16 (API_NOT_CONNECTED): dịch vụ Google Play hoặc kết nối Google API trên điện thoại chưa sẵn sàng. Hãy cập nhật Google Play services, kiểm tra tài khoản Google trên máy và thử lại; lỗi này không đồng nghĩa API Key Firebase sai.');
  }
  if (lower.includes('10:') || lower.includes('code: 10') || lower.includes('developer_error')) {
    return new Error(
      'Lỗi cấu hình SHA-1 / SHA-256 trên Firebase Console (Mã 10). Anh vui lòng kiểm tra lại SHA-1, SHA-256, package com.viluong.ai.business và file google-services.json.'
    );
  }
  if (lower.includes('access_denied') || lower.includes('403') || lower.includes('test user')) {
    return new Error(
      'Tài khoản Google này chưa được cấp quyền trên OAuth Consent Screen (403 access_denied). Nếu OAuth Consent Screen đang ở chế độ Testing, hãy thêm email này vào danh sách Test Users hoặc Publish Consent Screen.'
    );
  }
  if (lower.includes('12500')) {
    return new Error(
      'Lỗi cấu hình Google Sign-In (Mã 12500). Hãy kiểm tra Support email, OAuth consent screen (thêm Test Users nếu đang ở chế độ Testing) và SHA-1/SHA-256 trên Firebase Console.'
    );
  }
  if (lower.includes('network')) {
    return new Error('Không có kết nối mạng khi đăng nhập Google. Vui lòng kiểm tra Wi-Fi / 4G.');
  }
  if (lower.includes('requested action is invalid') || lower.includes('unauthorized-domain') || lower.includes('operation-not-allowed')) {
    return new Error(
      'Domain chưa được cấp phép hoặc chưa bật Google Sign-In trong Firebase Console > Authentication > Sign-in method.'
    );
  }
  return new Error(raw || 'Đăng nhập Google chưa thành công. Anh vui lòng thử lại.');
}

async function buildNativeFirebaseDiagHint(): Promise<string> {
  try {
    const d = await nativeGetFirebaseAuthDiagnostics();
    if (!d) return '';
    const issues: string[] = [];
    if (!d.pluginClassPresent) issues.push('thiếu class FirebaseAuthenticationPlugin');
    if (d.pluginRegisteredInBridge === false) issues.push('plugin chưa nạp vào Capacitor Bridge');
    if (!d.googleServicesConfigured) issues.push('thiếu android/app/google-services.json (google_app_id)');
    if (!d.defaultWebClientIdPresent) issues.push('thiếu default_web_client_id trong google-services.json');
    if (!d.firebaseAppInitialized) issues.push('FirebaseApp chưa khởi tạo');
    const webDiag = getFirebaseConfigDiagnostics();
    if (d.androidProjectId && webDiag.config.projectId && d.androidProjectId !== webDiag.config.projectId) {
      issues.push(
        `lệch Project ID (Android=${d.androidProjectId}, Web=${webDiag.config.projectId})`
      );
    }
    if (issues.length === 0) {
      return d.androidProjectId
        ? ` (Gói ${d.applicationId} · Project ${d.androidProjectId})`
        : ` (Gói ${d.applicationId})`;
    }
    return ` [Chẩn đoán APK ${d.applicationId}: ${issues.join('; ')}]`;
  } catch {
    return '';
  }
}

async function signInNativeAndroid(): Promise<{
  user: GoogleUserProfile;
  profile: GoogleUserProfile;
  accessToken: string | null;
}> {
  if (!Capacitor.isPluginAvailable('FirebaseAuthentication')) {
    const diagHint = await buildNativeFirebaseDiagHint();
    throw new Error(
      `FirebaseAuthentication plugin is not implemented on android.${diagHint}`
    );
  }

  const nativeDiag = await nativeGetFirebaseAuthDiagnostics().catch(() => null);
  if (nativeDiag && (!nativeDiag.googleServicesConfigured || !nativeDiag.defaultWebClientIdPresent)) {
    const diagHint = await buildNativeFirebaseDiagHint();
    throw new Error(
      `APK Android chưa có file google-services.json hợp lệ cho com.viluong.ai.business.${diagHint}`
    );
  }

  // Request the Drive and Calendar scopes in the same native consent flow.
  // Do not silently retry without scopes: that can authenticate Firebase while leaving
  // Google Drive without an OAuth access token, which looks like a successful login but
  // cannot upload or restore business data.
  const signInOptions = { scopes: SCOPES };

  let nativeResult: Awaited<ReturnType<typeof FirebaseAuthentication.signInWithGoogle>>;
  try {
    nativeResult = await FirebaseAuthentication.signInWithGoogle(signInOptions);
  } catch (nativeError: unknown) {
    const rawMsg = nativeError instanceof Error ? nativeError.message : String(nativeError || '');
    const lower = rawMsg.toLowerCase();
    if (
      lower.includes('10:') ||
      lower.includes('code: 10') ||
      lower.includes('developer_error') ||
      lower.includes('default_web_client_id') ||
      lower.includes('not implemented')
    ) {
      const diagHint = await buildNativeFirebaseDiagHint();
      throw new Error(`${rawMsg}${diagHint}`);
    }
    throw nativeError;
  }

  const accessToken = nativeResult.credential?.accessToken || null;
  if (accessToken) {
    saveGoogleAccessToken(accessToken, 3500);
  }

  const nativeUser = nativeResult.user;
  if (!nativeUser?.uid && !nativeUser?.email) {
    throw new Error(
      'Không nhận được thông tin tài khoản Google từ máy Android. Vui lòng kiểm tra Google Play Services và google-services.json.'
    );
  }

  const profile = toProfile(nativeUser);
  saveGoogleProfile(profile);
  if (!accessToken) {
    // Keep the Firebase identity, but do not pretend that Drive is connected.
    saveGoogleAccessToken(null);
  }
  return { user: profile, profile, accessToken };
}

export async function googleSignIn(): Promise<{
  user: GoogleUserProfile;
  profile: GoogleUserProfile;
  accessToken: string | null;
}> {
  // Unified auth layer:
  // 1) On Android APK -> native FirebaseAuthentication plugin ONLY (no Web SDK popup / no duplicate FirebaseAuth).
  if (Capacitor.isNativePlatform()) {
    try {
      return await signInNativeAndroid();
    } catch (err: unknown) {
      throw formatGoogleSignInError(err);
    }
  }

  // 2) On Web -> ensure Firebase Web App is initialized from VITE_FIREBASE_* or saved Settings config,
  //    then call the same unified FirebaseAuthentication plugin.
  await initFirebaseConfig();
  const app = getFirebaseAppSafe();
  if (!app) {
    const diag = getFirebaseConfigDiagnostics();
    const missing = diag.missingRequiredKeys.join(', ');
    throw new Error(
      `Chưa cấu hình khóa Firebase Web (${missing || 'VITE_FIREBASE_*'}). Anh vào Cài đặt -> Cấu hình Firebase Web để dán cấu hình thật hoặc thiết lập biến môi trường VITE_FIREBASE_* khi build.`
    );
  }

  try {
    const result = await FirebaseAuthentication.signInWithGoogle({
      scopes: SCOPES,
      customParameters: [{ key: 'prompt', value: 'select_account' }],
    });
    const accessToken = result.credential?.accessToken || null;
    if (accessToken) {
      saveGoogleAccessToken(accessToken, 3500);
    }
    if (!result.user) {
      throw new Error('Không nhận được thông tin người dùng sau khi đăng nhập Google.');
    }
    const profile = toProfile(result.user);
    saveGoogleProfile(profile);
    return { user: profile, profile, accessToken };
  } catch (err: unknown) {
    throw formatGoogleSignInError(err);
  }
}

export async function googleSignOut(): Promise<void> {
  try {
    if (Capacitor.isNativePlatform() || getFirebaseAppSafe()) {
      await FirebaseAuthentication.signOut();
    }
  } catch {
    // Ignore FirebaseAuthentication sign out error
  }
  saveGoogleAccessToken(null);
  saveGoogleProfile(null);
}
