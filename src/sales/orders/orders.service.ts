import { isSuperAdminEmail } from '../../super-admin/super-admin';
import { visibleActorName } from '../../super-admin/super-admin';
import { BadRequestException, Injectable } from '@nestjs/common';
import { Between, Column, In, Repository, Like } from 'typeorm';
import { Order } from './models/order.entity';
import { InjectRepository } from '@nestjs/typeorm';
import { OrderCreateDto } from './dto/order-create.dto';
import { UsersService } from '../../users/users.service';
import { ProductsService } from '../../catalog/products/products.service';
import { OrderUpdateDto } from './dto/order-update.dto';
import { OrderItem } from './models/order-item.entity';
import { OrderDelivery } from './models/order-delivery.entity';
import { DeliveryMethodsService } from '../delivery-methods/delivery-methods.service';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import { OrderPayment } from './models/order-payment.entity';
import { NotFoundError } from '../../errors/not-found.error';
import { Role } from '../../users/models/role.enum';
import { OrderItemDto } from './dto/order-item.dto';
import { OrderStatus } from './models/order-status.enum';
import { User } from 'src/users/models/user.entity';
import { MailService } from '../../mail/mail.service';
import moment from 'moment';
import { NotificationsService } from 'src/notifications/notification.service';
import { Shop } from 'src/catalog/shops/models/shop.entity';
import { OrderFilterDto } from './dto/order-filter.dto';
import { Address } from '../../address/models/address.entity';
import { NotificationsGateway } from 'src/notifications.gateway';
import { isOnlinePaymentMethod } from '../../payments/wipay/wipay.config';
import { GenericError } from '../../errors/generic.error';

const today = new Date();
const dayOfWeek = today.getDay(); // 0 (domingo) a 6 (sábado)
const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;

export const startOfWeek = new Date(today);
startOfWeek.setDate(today.getDate() - diffToMonday);
startOfWeek.setHours(0, 0, 0, 0);

export const endOfWeek = new Date(startOfWeek);
endOfWeek.setDate(startOfWeek.getDate() + 6);
endOfWeek.setHours(23, 59, 59, 999);

class OrderItemWithTotal extends OrderItem {
  @Column({ type: 'double precision' })
  total: number;
}

/** order_payments.paymentStatus de uma encomenda paga online (WiPay) */
const PAID = 'paid';

/**
 * Venda = encomenda concluída (confirmed) ou paga online e em curso/entregue (open/delivered + paid).
 * O estado da encomenda é o andamento do pedido; o pagamento está em payment.paymentStatus.
 */
export function salesWhere(extra: Record<string, unknown> = {}) {
  return [
    { ...extra, status: OrderStatus.Confirmed },
    { ...extra, status: In([OrderStatus.Open, OrderStatus.Delivered]), payment: { paymentStatus: PAID } },
  ];
}

/** Encomenda paga não se cancela nem se altera o que foi pago: o caminho é o reembolso (refunded) */
export function assertPaidOrderChange(order: Order, change: OrderUpdateDto) {
  if (order.payment?.paymentStatus !== PAID) return;
  if (change.status && [OrderStatus.Cancelled, OrderStatus.Failed, OrderStatus.Pending].includes(change.status)) {
    throw new GenericError(
      `Encomenda paga online: não pode passar a ${change.status}. Faça o reembolso na WiPay e marque-a como refunded.`,
    );
  }
  if (change.items) {
    throw new GenericError('Encomenda paga online: os itens não podem ser alterados');
  }
  if (change.payment && (change.payment.methodId !== order.payment.method?.id || (change.payment.paymentStatus && change.payment.paymentStatus !== PAID))) {
    throw new GenericError('Encomenda paga online: o pagamento não pode ser alterado (use refunded)');
  }
}

@Injectable()
export class OrdersService {
  constructor(
    @InjectRepository(Order)
    private readonly ordersRepository: Repository<Order>,
    @InjectRepository(Shop)
    private readonly shopsRepository: Repository<Shop>,
    private readonly usersService: UsersService,
    private readonly productsService: ProductsService,
    private readonly mailService: MailService,
    private readonly deliveryMethodsService: DeliveryMethodsService,
    private readonly paymentMethodsService: PaymentMethodsService,
    private readonly notificationsService: NotificationsService,
    private readonly notificationsGateway: NotificationsGateway,
  ) { }

  async getOrders(
    filters: OrderFilterDto,
    withUser = false,
    withProducts = false,
  ): Promise<Order[]> {
    const { 
      order_number, 
      customerName, 
      status, 
      paymentMethodId, 
      deliveryMethodId, 
      startDate, 
      endDate, 
      shopName 
    } = filters;
    
    const where: any = {};

    if (order_number && order_number.trim() !== '') {
      where.order_number = order_number;
    }

    if (customerName && customerName.trim() !== '') {
      where.fullName = Like(`%${customerName}%`);
    }

    if (status) {
      where.status = status;
    }

    if (paymentMethodId && paymentMethodId.trim() !== '') {
      where.payment = {
        method: {
          id: paymentMethodId
        }
      };
    }

    if (deliveryMethodId && deliveryMethodId.trim() !== '') {
      where.delivery = {
        method: {
          id: deliveryMethodId
        }
      };
    }

    if (startDate || endDate) {
      where.created = {};
      
      if (startDate && startDate.trim() !== '') {
        const start = new Date(startDate);
        start.setHours(0, 0, 0, 0);
        where.created.gte = start;
      }
      
      if (endDate && endDate.trim() !== '') {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        where.created.lte = end;
      }
    }

    if (shopName && shopName.trim() !== '') {
      where.items = {
        product: {
          shop: {
            shopName: shopName,
          },
        },
      };
    }

    return this.ordersRepository.find({
      where,
      relations: [
        ...(withUser ? ['user'] : []),
        'items',
        'items.product',
        'items.product.shop',
        ...(withProducts ? ['items.product'] : []),
        'delivery',
        'delivery.method',
        'payment',
        'payment.method',
        'return',
      ],
      order: {
        updated: 'DESC',
      },
    });
  }


  async getOrderByStatus(weekly: boolean = false, orderStatus: OrderStatus): Promise<number> {
    let where: any = {
      status: orderStatus,
    };
    if (weekly) {
      where.updated = Between(startOfWeek, endOfWeek);
    }

    if (orderStatus) {
      where.status = orderStatus;
    }

    return this.ordersRepository.count({ where });
  }

  async getTotalSales(weekly: boolean = false): Promise<number> {
    const confirmedOrders = await this.ordersRepository.find({
      where: salesWhere(weekly ? { updated: Between(startOfWeek, endOfWeek) } : {}),
      relations: ['items'],
    });

    let total = 0;

    for (const order of confirmedOrders) {
      for (const item of order.items) {
        total += item.price * item.quantity;
      }
    }

    return total;
  }

  async getSales(withUser = false, withProducts = false): Promise<Order[]> {
    return this.ordersRepository.find({
      where: salesWhere(), // concluídas, ou pagas online
      relations: [
        ...(withUser ? ['user'] : []),
        'items',
        ...(withProducts ? ['items.product'] : []),
        'delivery',
        'payment',
        'return',
      ],
      order: {
        updated: 'DESC',
      },
    });
  }

  async getUserOrders(userId: number): Promise<Order[]> {
    return this.ordersRepository.find({
      where: { user: { id: userId } },
      relations: [
        'user',
        'items',
        'items.product',
        'items.product.shop',
        'delivery',
        'payment',
        'return',
      ],
      order: {
        updated: 'DESC',
      },
    });
  }

  async getOrder(id: number): Promise<Order> {
    const order = await this.ordersRepository.findOne({
      where: { id },
      relations: [
        'user',
        'items',
        'items.product',
        'items.product.shop',
        'delivery',
        'payment',
        'return',
      ],
    });
    if (!order) {
      throw new NotFoundError('order', 'id', id.toString());
    }
    return order;
  }

  async getOrdersByEmail(email: string): Promise<Order[]> {
    return this.ordersRepository.find({
      where: { contactEmail: email },
      relations: [
        'items',
        'items.product',
        'items.product.shop',
        'delivery',
        'payment',
        'return',
      ],
    });
  }

  async checkOrderUser(userId: number, id: number): Promise<boolean> {
    const order = await this.ordersRepository.findOne({
      where: { id, user: { id: userId } },
      relations: ['user'],
    });
    return !!order;
  }

  async createOrder(
    userId: number | null,
    orderData: OrderCreateDto,
    ignoreSubscribers = false,
    request?: any,
    /** Importações (ex.: marketplace): origem explícita em vez da detetada pelo pedido HTTP */
    sourceOverride?: { source: string; details?: any },
  ): Promise<Order> {
    const order = new Order();
    if (userId) {
      order.user = await this.usersService.getUser(userId);
    }
    
    // Detectar origem do pedido
    const sourceInfo = sourceOverride
      ? { source: sourceOverride.source, details: sourceOverride.details ?? null }
      : this.detectOrderSource(request);
    order.source = sourceInfo.source;
    order.source_details = sourceInfo.details;
    
    // Método desligado no admin (ou WiPay inativa): o website não o pode usar.
    // As importações (sourceOverride) e a equipa (admin/manager/sales) não são bloqueadas.
    const createdByStaff = [Role.Admin, Role.Manager, Role.Sales].includes(order.user?.role as Role);
    if (request && !sourceOverride && !createdByStaff && !(await this.paymentMethodsService.isAvailableOnWebNow(
      await this.paymentMethodsService.getMethod(orderData.payment.methodId),
    ))) {
      throw new BadRequestException(
        'Este método de pagamento está temporariamente indisponível. Escolha outro método.',
      );
    }
    order.items = await this.getItems(order, orderData.items);
    order.fullName = orderData.fullName;
    order.contactEmail = orderData.contactEmail;
    order.contactPhone = orderData.contactPhone;
    order.message = orderData.message;
    const deliveryMethod = await this.deliveryMethodsService.getMethod(
      orderData.delivery.methodId,
    );
    const delivery = new OrderDelivery();
    Object.assign(delivery, orderData.delivery);
    order.delivery = delivery;
    order.delivery.method = deliveryMethod;

    // Address logic
    let addressPrice: number | undefined = undefined;
    if (orderData.delivery.addressId) {
      const addressRepo = this.ordersRepository.manager.getRepository(Address);
      const address = await addressRepo.findOne({ where: { id: orderData.delivery.addressId } });
      if (address) {
        delivery.addressEntity = address;
        addressPrice = address.price ?? undefined;
      }
    }
    // Set delivery price: address price if exists, else delivery method price
    delivery.price = addressPrice !== undefined ? addressPrice : deliveryMethod.price;

    const paymentMethod = await this.paymentMethodsService.getMethod(
      orderData.payment.methodId,
    );
    const payment = new OrderPayment();
    Object.assign(payment, orderData.payment);
    order.payment = payment;
    order.payment.method = paymentMethod;
    // Pagamento online: a encomenda fica pendente até a WiPay confirmar
    const paidOnline = isOnlinePaymentMethod(paymentMethod?.name);
    if (paidOnline) {
      order.payment.paymentStatus = 'awaiting_payment';
    }

    const total = order.items.reduce((acc, item) => {
      return acc + item.price * item.quantity;
    }, 0);
    const roundedTotal = Math.round(total * 100) / 100;

    let savedOrder = await this.ordersRepository.save(order, { listeners: !ignoreSubscribers });

    const orderNumber = this.generateOrderNumber(savedOrder);
    savedOrder.order_number = orderNumber;

    // 3. Segundo save (agora com order_number)
    savedOrder = await this.ordersRepository.save(savedOrder);

    if (savedOrder) {
      // Admin vê a encomenda logo (pendente); email e notificações só quando estiver paga
      this.notificationsGateway.broadcastOrderCreated(savedOrder);
      if (!paidOnline) {
        await this.sendOrderPlacedNotifications(savedOrder, order.items, delivery.price ?? 0);
      }
    }

    return savedOrder;
  }

  /** Email com a fatura + notificações a admins e lojistas (no ato da encomenda ou quando o pagamento online é confirmado) */
  async sendOrderPlacedNotifications(
    savedOrder: Order,
    items: OrderItem[] = savedOrder.items,
    deliveryPrice: number = savedOrder.delivery?.price ?? 0,
  ): Promise<void> {
    const itemsTotal = items.reduce((acc, item) => acc + item.price * item.quantity, 0);
    const finalTotal = itemsTotal + deliveryPrice;

    // Helper to format as currency
    const formatKz = (value: number) => `${value.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Kz`;

    // Prepare formatted items
    const formattedItems = items.map(item => ({
      ...item,
      price: formatKz(item.price),
      total: formatKz(item.price * item.quantity),
      product: item.product,
      quantity: item.quantity,
    }));

    const orderForEmail = {
      ...savedOrder,
      items: formattedItems,
      itemsTotal: formatKz(itemsTotal),
      deliveryPrice: formatKz(deliveryPrice),
      finalTotal: formatKz(finalTotal),
      created: moment(savedOrder.created).utcOffset('+01:00').format('DD/MM/YYYY [às] HH:mm'),
    };

    // Encomendas importadas podem não ter email (ex.: marketplace só com telefone)
    if (savedOrder.contactEmail) {
      await this.mailService.sendOrderInvoiceEmail(savedOrder.contactEmail, orderForEmail);
    }
    await this.notifySystemAdmin([Role.Admin, Role.Manager], savedOrder);
    await this.notifyShopkeepersOnOrder(savedOrder);
    await this.emailTeamNewOrder(savedOrder, finalTotal).catch(() => undefined);
  }

  /** Encomendas que precisam de alguém: pendentes, sem pagamento online por fazer e por assumir */
  async getUnclaimed(): Promise<Pick<Order, 'id' | 'order_number' | 'fullName' | 'created'>[]> {
    return this.ordersRepository
      .createQueryBuilder('o')
      .leftJoin('o.payment', 'p')
      .where('o.status = :pending', { pending: OrderStatus.Pending })
      .andWhere(`COALESCE(p."paymentStatus", '') <> 'awaiting_payment'`)
      .andWhere('o.claimed_at IS NULL')
      .select(['o.id', 'o.order_number', 'o.fullName', 'o.created'])
      .orderBy('o.created', 'ASC')
      .getMany();
  }

  /** Assumir (ou passar para mim) uma encomenda pendente */
  async claimOrder(id: number, user: User, takeOver = false): Promise<Order> {
    const order = await this.getOrder(id);
    if (order.status !== OrderStatus.Pending) {
      throw new BadRequestException(['Só se assumem encomendas pendentes.']);
    }
    if (order.claimedById && order.claimedById !== user.id && !takeOver) {
      throw new BadRequestException([`Já foi assumida por ${order.claimedByName || 'outra pessoa'}.`]);
    }
    const name = visibleActorName(user, [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || user.email);
    await this.ordersRepository
      .createQueryBuilder()
      .update(Order)
      .set({ claimedById: user.id, claimedByName: name.slice(0, 120), claimedAt: new Date() } as any)
      .where('id = :id', { id })
      .callListeners(false)
      .execute();
    const updated = await this.getOrder(id);
    this.notificationsGateway.broadcastOrderUpdated(updated);
    return updated;
  }

  /** Largar a encomenda (volta para a fila e o alarme volta a tocar) */
  async releaseOrder(id: number, user: User): Promise<Order> {
    const order = await this.getOrder(id);
    if (order.claimedById && order.claimedById !== user.id && user.role !== Role.Admin) {
      throw new BadRequestException(['Só quem assumiu (ou um admin) pode largar a encomenda.']);
    }
    await this.ordersRepository
      .createQueryBuilder()
      .update(Order)
      .set({ claimedById: null, claimedByName: null, claimedAt: null } as any)
      .where('id = :id', { id })
      .callListeners(false)
      .execute();
    const updated = await this.getOrder(id);
    this.notificationsGateway.broadcastOrderUpdated(updated);
    return updated;
  }

  /**
   * Email à equipa em cada encomenda nova (chega ao telemóvel mesmo com o admin fechado).
   * Destinatários: ORDERS_ALERT_EMAILS (lista separada por vírgulas) ou todos os admin e manager.
   */
  async emailTeamNewOrder(order: Order, total?: number): Promise<void> {
    const configured = (process.env.ORDERS_ALERT_EMAILS || '')
      .split(',')
      .map((e) => e.trim())
      .filter((e) => e && !isSuperAdminEmail(e));
    let recipients = configured;
    if (!recipients.length) {
      const team = [
        ...((await this.usersService.findUsersByRole(Role.Admin)) || []),
        ...((await this.usersService.findUsersByRole(Role.Manager)) || []),
      ];
      recipients = [...new Set(team.map((u) => u.email).filter(Boolean))];
    }
    if (!recipients.length) return;

    const items = order.items || [];
    const sum = total ?? items.reduce((a, i) => a + Number(i.price) * Number(i.quantity), 0) + Number(order.delivery?.price || 0);
    const kz = `${Number(sum).toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Kz`;
    const when = moment(order.created).utcOffset('+01:00').format('DD/MM/YYYY [às] HH:mm');
    const lines = items
      .map((i) => `• ${i.quantity} × ${i.product?.name ?? 'produto #' + (i.product?.id ?? '')}`)
      .join('\n');
    const adminUrl = (process.env.ADMIN_URL || 'https://admin.encontrarshopping.com').replace(/\/+$/, '');
    const text =
      `Nova encomenda ${order.order_number ?? '#' + order.id} (${when})\n\n` +
      `Cliente: ${order.fullName}\nTelefone: ${order.contactPhone}\n` +
      `Pagamento: ${order.payment?.method?.name ?? '—'}\nTotal: ${kz}\n\n` +
      (lines ? `${lines}\n\n` : '') +
      `Abrir no painel: ${adminUrl}/sales/orders/${order.id}\n`;
    await Promise.all(
      recipients.map((to) =>
        this.mailService.sendMailWithAttachment({
          to,
          subject: `Nova encomenda ${order.order_number ?? '#' + order.id} — ${order.fullName}`,
          text,
          attachments: [],
        }),
      ),
    );
  }

  async notifySystemAdmin(roles: Array<Role>, order: Order) {
    const promises = roles.map((role) =>
      this.notificationsService.notifyUsersByRole({
        title: `Novo pedido #${order.order_number}`,
        message: `Um novo pedido foi realizado: #${order.order_number}`,
        role: role,
        type: 'order' as any,
        relatedEntityId: order.id,
        actionUrl: `/sales/orders/${order.id}`,
      })
    );
    await Promise.all(promises);
  }

  async notifyShopkeepersOnOrder(order: any): Promise<any> {
    const uniqueShopkeepers = new Map<number, { userId: number; products: { id: number; quantity: number }[] }>();

    for (const item of order.items) {
      const product_ = await this.productsService.getProduct(item.productId);
      const shop = await this.shopsRepository.findOne({
        where: { id: product_.shopId },
        relations: ['user'],
      });
      if (!shop || !shop.user) continue;
      if (!uniqueShopkeepers.has(shop.user.id)) {
        uniqueShopkeepers.set(shop.user.id, {
          userId: shop.user.id,
          products: [],
        });
      }
      uniqueShopkeepers.get(shop.user.id)?.products.push({ id: product_.id, quantity: item.quantity });
    }
    for (const shopkeeper of uniqueShopkeepers.values()) {
      const productDetails = shopkeeper.products.map(p => `ID: ${p.id}, Qty: ${p.quantity}`).join(' | ');
      await this.notificationsService.createNotification({
        title: `New Order #${order.order_number}, Products: ${productDetails}`,
        message: `Products in your order: ${productDetails}`,
        userId: shopkeeper.userId,
      });
    }
  }

  private async getItems(order: Order, items: OrderItemDto[]) {
    const res = [];
    for (const item of items) {
      const product = await this.productsService.getProduct(
        item.productId,
        order.user &&
        [Role.Admin, Role.Manager, Role.Sales].includes(order.user.role),
      );
      // nem a equipa pode vender um produto que ainda não foi aprovado (ou foi rejeitado)
      if (product.approvalStatus && product.approvalStatus !== 'approved') {
        throw new BadRequestException(`O produto "${product.name}" ainda não foi aprovado e não pode ser vendido.`);
      }
      // getProduct já traz a promoção ativa: a encomenda grava o preço que o cliente viu
      const price =
        product.hasActivePromotion && typeof product.promotionalPrice === 'number'
          ? product.promotionalPrice
          : product.price;
      res.push({
        product,
        quantity: item.quantity,
        price,
        total: price * item.quantity,
      } as OrderItemWithTotal);
    }
    return res;
  }

  async updateOrder(
    id: number,
    orderData: OrderUpdateDto,
    ignoreSubscribers = false,
  ): Promise<Order> {
    const order = await this.getOrder(id);
    assertPaidOrderChange(order, orderData);
    if (orderData.status === OrderStatus.Refunded && order.payment?.paymentStatus === PAID) {
      orderData = { ...orderData, payment: undefined };
      order.payment.paymentStatus = 'refunded';
    }
    if (orderData.items) {
      order.items = await this.getItems(order, orderData.items);
    }
    if (orderData.delivery) {
      const deliveryMethod = await this.deliveryMethodsService.getMethod(
        orderData.delivery.methodId,
      );
      Object.assign(order.delivery, orderData.delivery);
      order.delivery.method = deliveryMethod;
      
      // Update delivery price based on address or method
      let addressPrice: number | undefined = undefined;
      if (orderData.delivery.addressId) {
        const addressRepo = this.ordersRepository.manager.getRepository(Address);
        const address = await addressRepo.findOne({ where: { id: orderData.delivery.addressId } });
        if (address) {
          order.delivery.addressEntity = address;
          addressPrice = address.price ?? undefined;
        }
      }
      order.delivery.price = addressPrice !== undefined ? addressPrice : deliveryMethod.price;
    }
    if (orderData.payment) {
      const paymentMethod = await this.paymentMethodsService.getMethod(
        orderData.payment.methodId,
      );
      Object.assign(order.payment, orderData.payment);
      order.payment.method = paymentMethod;
    }
    const { delivery, payment, items, ...toAssign } = orderData;
    Object.assign(order, toAssign);
    // Motivo só existe em encomendas canceladas
    if (orderData.status && orderData.status !== OrderStatus.Cancelled) {
      order.cancellationReason = null;
      order.cancellationNote = null;
    }
    const updatedOrder = await this.ordersRepository.save(order, { listeners: !ignoreSubscribers });
    
    // Emit WebSocket event for real-time order list update
    this.notificationsGateway.broadcastOrderUpdated(updatedOrder);
    
    return updatedOrder;
  }

  async deleteOrder(id: number): Promise<void> {
    const order = await this.getOrder(id);
    if (order.payment?.paymentStatus === PAID) {
      throw new GenericError('Encomenda paga online: não pode ser apagada (registe um reembolso)');
    }
    await this.ordersRepository.delete({ id });
    return;
  }

  generateOrderNumber(order: Order): string {
    const year = new Date(order.created).getFullYear();
    const paddedId = order.id.toString().padStart(6, '0');
    return `Enc${year}/${paddedId}`;
  }

  /**
   * Detectar origem do pedido baseado no request
   * @private
   */
  private detectOrderSource(request?: any): { source: string; details: any } {
    if (!request) {
      return {
        source: 'unknown',
        details: null,
      };
    }

    const userAgent = request.headers?.['user-agent'] || '';
    const ua = userAgent.toLowerCase();

    let source = 'unknown';
    let platform_type = 'unknown';

    // Mobile App Flutter
    if (ua.includes('encontrarapp')) {
      if (ua.includes('android')) {
        source = 'android';
        platform_type = 'mobile-app';
      } else if (ua.includes('ios')) {
        source = 'ios';
        platform_type = 'mobile-app';
      } else {
        source = 'mobile-app';
        platform_type = 'mobile-app';
      }
    }
    // Dart/Flutter genérico
    else if (ua.includes('dart') && (ua.includes('android') || ua.includes('dalvik'))) {
      source = 'android';
      platform_type = 'mobile-app';
    } else if (ua.includes('dart') && (ua.includes('ios') || ua.includes('cfnetwork'))) {
      source = 'ios';
      platform_type = 'mobile-app';
    }
    // Web browsers
    else if (ua.includes('mozilla') || ua.includes('chrome') || ua.includes('safari') || ua.includes('firefox')) {
      source = 'web';
      platform_type = 'web-app';

      // Detectar browser específico
      if (ua.includes('chrome') && !ua.includes('edg')) {
        source = 'web-chrome';
      } else if (ua.includes('firefox')) {
        source = 'web-firefox';
      } else if (ua.includes('safari') && !ua.includes('chrome')) {
        source = 'web-safari';
      } else if (ua.includes('edg')) {
        source = 'web-edge';
      }
    }
    // API clients
    else if (ua.includes('postman')) {
      source = 'postman';
      platform_type = 'api-client';
    } else if (ua.includes('insomnia')) {
      source = 'insomnia';
      platform_type = 'api-client';
    }

    // Extrair versão do app se disponível
    let app_version = 'unknown';
    const versionMatch = ua.match(/encontrarapp\/([\d.]+)/i);
    if (versionMatch) {
      app_version = versionMatch[1];
    }

    return {
      source: source,
      details: {
        user_agent: userAgent,
        platform_type: platform_type,
        app_version: app_version,
        ip_address: request.ip || request.connection?.remoteAddress,
        referer: request.headers?.['referer'] || request.headers?.['origin'],
      },
    };
  }
}
