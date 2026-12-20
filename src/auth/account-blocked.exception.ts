import { ForbiddenException } from '@nestjs/common';

export const ACCOUNT_BLOCKED_CODE = 'account_blocked';
export const ACCOUNT_BLOCKED_MESSAGE = 'Conta bloqueada. Contacte o apoio ao cliente.';

/** Conta bloqueada pelo admin (403, code account_blocked) */
export class AccountBlockedException extends ForbiddenException {
  constructor() {
    super({
      statusCode: 403,
      code: ACCOUNT_BLOCKED_CODE,
      message: ACCOUNT_BLOCKED_MESSAGE,
      error: 'Forbidden',
    });
  }
}
