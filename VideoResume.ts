import { NativeModules } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const M: any = NativeModules.NewPipeExtractorModule;
const META_KEY = 'snowify_video_resume';

export interface SavedVideo {
  url: string;
  positionMs: number;
  durationMs: number;
  local: boolean;
}

export interface VideoMeta {
  url: string;
  name: string;
  thumbnailUrl: string;
}

export async function getSavedVideo(): Promise<SavedVideo | null> {
  try {
    const r = await M.getSavedVideo();
    if (!r || typeof r.url !== 'string' || !r.url) return null;
    return {
      url: r.url,
      positionMs: Number(r.positionMs) || 0,
      durationMs: Number(r.durationMs) || 0,
      local: !!r.local,
    };
  } catch {
    return null;
  }
}

export async function clearSavedVideo(): Promise<void> {
  try {
    await M.clearSavedVideo();
  } catch {
    // ignore, non-critical
  }
}

export function rememberVideo(url: string, local: boolean): void {
  try {
    M.rememberVideo(url, local);
  } catch {
    // ignore, non-critical
  }
}

export async function saveVideoMeta(t: { url: string; name: string; thumbnailUrl?: string }): Promise<void> {
  try {
    await AsyncStorage.setItem(
      META_KEY,
      JSON.stringify({ url: t.url, name: t.name, thumbnailUrl: t.thumbnailUrl || '' }),
    );
  } catch {
    // ignore, non-critical
  }
}

export async function loadVideoMeta(): Promise<VideoMeta | null> {
  try {
    const raw = await AsyncStorage.getItem(META_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || typeof p.url !== 'string' || typeof p.name !== 'string') return null;
    return { url: p.url, name: p.name, thumbnailUrl: typeof p.thumbnailUrl === 'string' ? p.thumbnailUrl : '' };
  } catch {
    return null;
  }
}