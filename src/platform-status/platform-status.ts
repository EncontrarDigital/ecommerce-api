/**
 * Centro de controlo: o que o admin decide e que o site e as apps leem em GET /platform/status.
 * Guardado como JSON num setting (sem migrations). Tudo é normalizado aqui, tanto ao gravar como ao ler.
 */
export const PLATFORM_CHANNELS = ['web', 'android', 'ios'] as const;
export type PlatformChannel = (typeof PLATFORM_CHANNELS)[number];

export const PLATFORM_STATUS_SETTING = 'Plataforma: estado (centro de controlo)';

export interface MaintenanceState {
  enabled: boolean;
  title: string;
  message: string;
  /** Previsão de regresso (ISO), opcional */
  until: string | null;
}

export type NoticeLevel = 'info' | 'warning' | 'critical';

export interface PlatformNotice {
  id: string;
  active: boolean;
  channels: PlatformChannel[];
  level: NoticeLevel;
  text: string;
  linkUrl: string | null;
  linkLabel: string | null;
  /** O cliente pode fechar o aviso */
  dismissible: boolean;
  startsAt: string | null;
  endsAt: string | null;
}

export interface AppVersionRule {
  /** Abaixo desta versão a app mostra "Atualize a app" e não deixa continuar */
  minVersion: string | null;
  /** Abaixo desta versão a app sugere atualizar, mas deixa continuar */
  recommendedVersion: string | null;
  message: string;
  storeUrl: string;
}

export interface PlatformStatus {
  maintenance: Record<PlatformChannel, MaintenanceState>;
  notices: PlatformNotice[];
  apps: { android: AppVersionRule; ios: AppVersionRule };
  updatedAt: string | null;
  updatedBy: string | null;
}

export const DEFAULT_MAINTENANCE_TITLE = 'Estamos em manutenção';
export const DEFAULT_MAINTENANCE_MESSAGE =
  'Estamos a melhorar o Encontrar para si. Voltamos em breve. Obrigado pela paciência.';
export const DEFAULT_UPDATE_MESSAGE =
  'Há uma nova versão do Encontrar. Atualize para continuar a comprar.';
export const STORE_URLS = {
  android: 'https://play.google.com/store/apps/details?id=co.ao.encontrar_mobile_app',
  ios: 'https://apps.apple.com/app/id6759307280',
};

const str = (v: unknown, max = 500): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';
const optStr = (v: unknown, max = 500): string | null => str(v, max) || null;
const bool = (v: unknown): boolean => v === true || v === 'true';
const isoOrNull = (v: unknown): string | null => {
  const s = str(v, 40);
  if (!s) return null;
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d.toISOString();
};
const VERSION = /^\d+(\.\d+){0,3}$/;
const versionOrNull = (v: unknown): string | null => {
  const s = str(v, 20);
  return VERSION.test(s) ? s : null;
};
const httpUrlOrNull = (v: unknown): string | null => {
  const s = str(v, 500);
  return /^https?:\/\/\S+$/i.test(s) || /^\/\S*$/.test(s) ? s : null;
};

function normalizeMaintenance(v: any): MaintenanceState {
  return {
    enabled: bool(v?.enabled),
    title: str(v?.title, 120) || DEFAULT_MAINTENANCE_TITLE,
    message: str(v?.message, 600) || DEFAULT_MAINTENANCE_MESSAGE,
    until: isoOrNull(v?.until),
  };
}

function normalizeNotice(v: any, i: number): PlatformNotice | null {
  const text = str(v?.text, 300);
  if (!text) return null;
  const channels = Array.isArray(v?.channels)
    ? PLATFORM_CHANNELS.filter((c) => v.channels.includes(c))
    : [...PLATFORM_CHANNELS];
  const level: NoticeLevel = ['info', 'warning', 'critical'].includes(v?.level) ? v.level : 'info';
  return {
    id: str(v?.id, 40).replace(/[^\w-]/g, '') || `n${Date.now().toString(36)}${i}`,
    active: v?.active === undefined ? true : bool(v.active),
    channels: channels.length ? channels : [...PLATFORM_CHANNELS],
    level,
    text,
    linkUrl: httpUrlOrNull(v?.linkUrl),
    linkLabel: optStr(v?.linkLabel, 40),
    dismissible: v?.dismissible === undefined ? true : bool(v.dismissible),
    startsAt: isoOrNull(v?.startsAt),
    endsAt: isoOrNull(v?.endsAt),
  };
}

function normalizeApp(v: any, platform: 'android' | 'ios'): AppVersionRule {
  return {
    minVersion: versionOrNull(v?.minVersion),
    recommendedVersion: versionOrNull(v?.recommendedVersion),
    message: str(v?.message, 300) || DEFAULT_UPDATE_MESSAGE,
    storeUrl: httpUrlOrNull(v?.storeUrl) || STORE_URLS[platform],
  };
}

export function normalizePlatformStatus(raw: any): PlatformStatus {
  const v = raw && typeof raw === 'object' ? raw : {};
  const notices = (Array.isArray(v.notices) ? v.notices : [])
    .slice(0, 20)
    .map(normalizeNotice)
    .filter((n): n is PlatformNotice => !!n);
  return {
    maintenance: {
      web: normalizeMaintenance(v.maintenance?.web),
      android: normalizeMaintenance(v.maintenance?.android),
      ios: normalizeMaintenance(v.maintenance?.ios),
    },
    notices,
    apps: { android: normalizeApp(v.apps?.android, 'android'), ios: normalizeApp(v.apps?.ios, 'ios') },
    updatedAt: isoOrNull(v.updatedAt),
    updatedBy: optStr(v.updatedBy, 120),
  };
}

export function parsePlatformStatus(json: string | null | undefined): PlatformStatus {
  try {
    return normalizePlatformStatus(json ? JSON.parse(json) : {});
  } catch {
    return normalizePlatformStatus({});
  }
}

/** Para o público: só avisos ativos e dentro do período. */
export function publicPlatformStatus(s: PlatformStatus, now = new Date()): PlatformStatus {
  const t = now.getTime();
  return {
    ...s,
    notices: s.notices.filter(
      (n) =>
        n.active &&
        (!n.startsAt || new Date(n.startsAt).getTime() <= t) &&
        (!n.endsAt || new Date(n.endsAt).getTime() > t),
    ),
    updatedBy: null,
  };
}

/** Compara versões "2.3.10" > "2.3.9". */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}
