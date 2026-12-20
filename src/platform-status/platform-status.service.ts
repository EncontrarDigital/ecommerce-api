import { Injectable } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';
import {
  normalizePlatformStatus,
  parsePlatformStatus,
  PLATFORM_STATUS_SETTING,
  PlatformStatus,
  publicPlatformStatus,
} from './platform-status';

@Injectable()
export class PlatformStatusService {
  /** Cache curta: o endpoint público é chamado por todos os clientes a cada abertura. */
  private cache: { at: number; value: PlatformStatus } | null = null;
  private static readonly TTL_MS = 10_000;

  constructor(private readonly settings: SettingsService) {}

  async get(): Promise<PlatformStatus> {
    if (this.cache && Date.now() - this.cache.at < PlatformStatusService.TTL_MS) {
      return this.cache.value;
    }
    const setting = await this.settings.findSettingByName(PLATFORM_STATUS_SETTING);
    const value = parsePlatformStatus(setting?.value);
    this.cache = { at: Date.now(), value };
    return value;
  }

  async getPublic(): Promise<PlatformStatus> {
    return publicPlatformStatus(await this.get());
  }

  async save(input: unknown, by: string | null): Promise<PlatformStatus> {
    const value = normalizePlatformStatus({
      ...(input as object),
      updatedAt: new Date().toISOString(),
      updatedBy: by,
    });
    const setting = await this.settings.findSettingByName(PLATFORM_STATUS_SETTING);
    if (!setting) throw new Error(`Setting em falta: ${PLATFORM_STATUS_SETTING}`);
    await this.settings.updateSetting(setting.id, { value: JSON.stringify(value) });
    this.cache = { at: Date.now(), value };
    return value;
  }
}
