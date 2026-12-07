import { Injectable, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import { WipayClient } from './wipay.client';
import { describeToken, WipayTokenStore } from './wipay.token-store';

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

  constructor(private readonly client: WipayClient, private readonly store: WipayTokenStore) {}

  /** Garante que existe um token de assinatura antes de a WiPay assinar (chamado ao abrir um checkout) */
  async prepare(): Promise<void> {
    await this.store.ensureCurrent(() => this.client.requestSignatureToken());
  }

  /**
   * Verifica contra o token atual e o anterior (guardados no Redis). Não pede token novo quando falha:
   * cada pedido cria um token e mudaria a chave com que a WiPay assina os retries.
   */
  async verify(rawBody: Buffer | undefined, signature: string | undefined): Promise<boolean> {
    if (!rawBody || !signature) {
      this.logger.warn(`Callback WiPay sem ${!rawBody ? 'corpo' : 'header signature'}`);
      return false;
    }
    let candidates = await this.store.candidates();
    if (!candidates.length) {
      await this.prepare();
      candidates = await this.store.candidates();
    }
    if (candidates.some((t) => signaturesMatch(computeWipaySignature(t.token, rawBody), signature))) {
      return true;
    }
    this.logger.warn(
      `Callback WiPay com assinatura inválida (${rawBody.length} bytes; tokens testados: ${
        candidates.map((t) => describeToken(t.token)).join(', ') || 'nenhum'
      })`,
    );
    return false;
  }
}
