import { Controller, Get } from '@nestjs/common';

const STARTED_AT = new Date();

/**
 * Versão da API para o painel mostrar (data do arranque em Luanda · commit).
 * Railway define RAILWAY_GIT_COMMIT_SHA em cada deploy. Não expõe nada sensível.
 */
@Controller('version')
export class VersionController {
  @Get()
  version() {
    const commit = (process.env.RAILWAY_GIT_COMMIT_SHA || process.env.GIT_COMMIT || 'local').slice(0, 7);
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Luanda', year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(STARTED_AT)
      .replace(/-/g, '.');
    return { version: day, commit, builtAt: STARTED_AT.toISOString() };
  }
}
