import { Injectable, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import { WipayClient } from './wipay.client';

/** HexEncode(HMAC-SHA-256(signature access_token, raw HTTP body)) */
export function computeWipaySignature(signatureToken: string, rawBody: Buffer | string): string {
  return createHmac('sha256', signatureToken).update(rawBody).digest('hex');
}

export function signaturesMatch(expectedHex: string, receivedHex: string | undefined): boolean {
  if (!receivedHex) return false;
  const received = receivedHex.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(received) || received.length !== expectedHex.length) return false;
  return timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(received, 'hex'));
}

@Injectable()
export class WipaySignatureVerifier {
  private readonly logger = new Logger(WipaySignatureVerifier.name);

  constructor(private readonly client: WipayClient) {}

  /**
   * Verifica a assinatura com o token em cache; se não bater, renova o token uma vez
   * (a WiPay pode ter rodado o token de assinatura) e volta a verificar.
   */
  async verify(rawBody: Buffer | undefined, signature: string | undefined): Promise<boolean> {
    if (!rawBody || !signature) return false;
    const token = await this.client.getToken('signature');
    if (signaturesMatch(computeWipaySignature(token, rawBody), signature)) {
      return true;
    }
    const fresh = await this.client.getToken('signature', true);
    if (fresh !== token && signaturesMatch(computeWipaySignature(fresh, rawBody), signature)) {
      return true;
    }
    this.logger.warn('Callback WiPay com assinatura inválida');
    return false;
  }
}
