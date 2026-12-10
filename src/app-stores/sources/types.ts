export type Platform = 'android' | 'ios';

export interface DailyRow {
  date: string; // YYYY-MM-DD
  installs?: number | null;
  uninstalls?: number | null;
  updates?: number | null;
  activeDevices?: number | null;
  crashRate?: number | null;
  anrRate?: number | null;
  avgRating?: number | null;
}

export interface BreakdownRow {
  date: string;
  dimension: 'country_installs' | 'version_devices';
  label: string;
  value: number;
}

export interface ReviewRow {
  externalId: string;
  author: string;
  rating: number;
  title?: string | null;
  text: string;
  reviewedAt: Date;
  appVersion?: string | null;
  country?: string | null;
  device?: string | null;
  replyText?: string | null;
  replyAt?: Date | null;
}

export interface SourceResult {
  daily: DailyRow[];
  breakdown: BreakdownRow[];
  reviews: ReviewRow[];
  liveVersion?: string | null;
  releaseState?: string | null;
  /** Partes que falharam sem impedir as outras (ex.: bucket sem acesso). */
  warnings: string[];
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const daysAgo = (n: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d;
};
