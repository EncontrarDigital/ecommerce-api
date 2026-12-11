import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentMethod } from './models/payment-method.entity';
import { Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { PaymentMethodDto } from './dto/payment-method.dto';
import { PaymentMethodStatusDto } from './dto/payment-method-status.dto';
import { NotFoundError } from '../../errors/not-found.error';
import { isOnlinePaymentMethod } from '../../payments/wipay/wipay.config';
import { PaymentHealthService } from './payment-health.service';

@Injectable()
export class PaymentMethodsService {
  constructor(
    @InjectRepository(PaymentMethod)
    private readonly paymentMethodsRepository: Repository<PaymentMethod>,
    private readonly config: ConfigService,
    private readonly health: PaymentHealthService,
  ) {}

  /** Todos os métodos, incluindo os desligados (admin, exportação, importações) */
  async getMethods(): Promise<PaymentMethod[]> {
    return this.paymentMethodsRepository.find({ order: { id: 'ASC' } });
  }

  /** Métodos que o website pode mostrar: ligados para o website e, na WiPay, com a integração ativa */
  async getWebMethods(): Promise<PaymentMethod[]> {
    const methods = await this.paymentMethodsRepository.find({
      where: { enabledWeb: true },
      order: { id: 'ASC' },
    });
    const paused = await this.health.isPaused();
    return methods.filter((m) => this.isAvailableOnWeb(m, paused));
  }

  /**
   * O cliente pode usar este método no website agora?
   * WiPay: ligada no servidor, ligada no admin e sem pausa automática (falhas seguidas).
   */
  isAvailableOnWeb(method: PaymentMethod, onlinePaused = false): boolean {
    if (!method.enabledWeb) return false;
    if (isOnlinePaymentMethod(method.name)) {
      return this.config.get<string>('wipay.enabled') === 'true' && !onlinePaused;
    }
    return true;
  }

  /** Igual a isAvailableOnWeb, a consultar a pausa automática */
  async isAvailableOnWebNow(method: PaymentMethod): Promise<boolean> {
    if (!isOnlinePaymentMethod(method.name)) return this.isAvailableOnWeb(method);
    return this.isAvailableOnWeb(method, await this.health.isPaused());
  }

  async getMethod(id: number): Promise<PaymentMethod> {
    const method = await this.paymentMethodsRepository.findOne({
      where: { id },
    });
    if (!method) {
      throw new NotFoundError('payment method', 'id', id.toString());
    }
    return method;
  }

  async createMethod(methodData: PaymentMethodDto): Promise<PaymentMethod> {
    const method = new PaymentMethod();
    method.name = methodData.name;
    method.description = methodData.description;
    method.price = methodData.price;
    return this.paymentMethodsRepository.save(method);
  }

  async updateMethod(
    id: number,
    methodData: PaymentMethodDto,
  ): Promise<PaymentMethod> {
    const method = await this.getMethod(id);
    Object.assign(method, methodData);
    return this.paymentMethodsRepository.save(method);
  }

  async setStatus(
    id: number,
    status: PaymentMethodStatusDto,
  ): Promise<PaymentMethod> {
    const method = await this.getMethod(id);
    if (typeof status.enabledWeb === 'boolean') method.enabledWeb = status.enabledWeb;
    if (typeof status.enabledApp === 'boolean') method.enabledApp = status.enabledApp;
    return this.paymentMethodsRepository.save(method);
  }

  async deleteMethod(id: number): Promise<boolean> {
    await this.getMethod(id);
    await this.paymentMethodsRepository.delete({ id });
    return true;
  }
}
