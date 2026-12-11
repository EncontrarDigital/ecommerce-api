import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  RawBodyRequest,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { WipayService } from './wipay.service';
import { WipayCheckoutDto } from './dto/wipay-checkout.dto';
import { WipaySwitchMethodDto } from './dto/wipay-switch-method.dto';

@ApiTags('payments')
@Controller('payments/wipay')
export class WipayController {
  constructor(private readonly wipay: WipayService) {}

  /** Cria o checkout da WiPay para a encomenda e devolve o link para onde o website redireciona */
  @Post('checkout')
  @HttpCode(200)
  checkout(@Body() body: WipayCheckoutDto) {
    return this.wipay.startCheckout(body.orderId, body.contactEmail);
  }

  /** Estado do pagamento para a página de retorno do website */
  @Get('status/:token')
  status(@Param('token', new ParseUUIDPipe()) token: string) {
    return this.wipay.getStatus(token);
  }

  /** Nova tentativa dentro da janela de pagamento */
  @Post('retry/:token')
  @HttpCode(200)
  retry(@Param('token', new ParseUUIDPipe()) token: string) {
    return this.wipay.retryCheckout(token);
  }

  /** Não conseguiu pagar online: a mesma encomenda passa a pagamento na entrega */
  @Post('switch-method')
  @HttpCode(200)
  switchMethod(@Body() body: WipaySwitchMethodDto) {
    return this.wipay.switchToOfflineMethod(
      { token: body.token, orderId: body.orderId, contactEmail: body.contactEmail },
      body.methodId,
    );
  }
}

@ApiTags('webhooks')
@Controller('webhooks')
export class WipayWebhookController {
  constructor(private readonly wipay: WipayService) {}

  /**
   * Callback da WiPay. Responde 2xx assim que o resultado fica guardado (retries são idempotentes);
   * assinatura inválida → 401 (a WiPay volta a tentar).
   */
  @Post('wipay')
  @HttpCode(200)
  async callback(@Req() req: RawBodyRequest<Request>, @Headers('signature') signature?: string) {
    const outcome = await this.wipay.handleCallback(req.rawBody, signature);
    if (outcome === 'invalid-signature') {
      throw new UnauthorizedException(['invalid signature']);
    }
    return { received: true };
  }
}
