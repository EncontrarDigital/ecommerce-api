import { DataSource } from 'typeorm';
import {
  Body,
  Controller,
  ForbiddenException,
  BadRequestException,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Role } from '../../users/models/role.enum';
import { OrdersService } from './orders.service';
import { OrderIdempotencyService } from './order-idempotency.service';
import { OrderCreateDto } from './dto/order-create.dto';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ReqUser } from '../../auth/decorators/user.decorator';
import { User } from '../../users/models/user.entity';
import { OrderUpdateDto } from './dto/order-update.dto';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Order } from './models/order.entity';
import { OrderFilterDto } from './dto/order-filter.dto';
import { Request } from 'express';

/** Mudanças de estado que a equipa pode fazer à mão (os pagamentos online mudam o estado por outro caminho) */
const ORDER_TRANSITIONS: Record<string, string[]> = {
  pending: ['confirmed', 'open', 'delivered', 'cancelled', 'failed'],
  confirmed: ['open', 'delivered', 'cancelled'],
  open: ['delivered', 'cancelled'],
  delivered: ['refunded'],
  failed: ['pending', 'cancelled'],
  cancelled: [],
  refunded: [],
};

@ApiTags('orders')
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly idempotency: OrderIdempotencyService,
    private readonly db: DataSource,
  ) {}

  /** Encomendas (ids) que têm produtos das lojas deste lojista */
  private async shopOrderIds(user: User): Promise<Set<number>> {
    const rows: { id: number }[] = await this.db.query(
      `SELECT DISTINCT oi."orderId" AS id
         FROM order_items oi
         JOIN products p ON p.id = oi."productId"
         JOIN shops s ON s.id = p."shopId"
        WHERE s."userId" = $1`,
      [user.id],
    );
    return new Set(rows.map((r) => Number(r.id)));
  }

  @Post()
  @ApiCreatedResponse({ type: Order, description: 'Order created' })
  @ApiBadRequestResponse({ description: 'Invalid order data' })
  @ApiNotFoundResponse({ description: 'Product not found' })
  async createOrder(
    @ReqUser() user: User | null,
    @Body() body: OrderCreateDto,
    @Req() request: Request,
  ): Promise<Order> {
    // Mesmo checkout repetido (duplo clique, dois separadores, rede lenta) → a mesma encomenda
    const key = this.idempotency.normalize(request.headers['idempotency-key']);
    if (!key) {
      return await this.ordersService.createOrder(user?.id ?? null, body, false, request);
    }
    return this.idempotency.run(
      key,
      body.contactEmail,
      () => this.ordersService.createOrder(user?.id ?? null, body, false, request),
      (orderId) => this.ordersService.getOrder(orderId),
    );
  }

  @Roles(Role.Admin, Role.Manager, Role.Sales)
  @Post('/notifyShopkeepersOnOrder')
  // @ApiCreatedResponse({ type: Order, description: 'Order created' })
  @ApiBadRequestResponse({ description: 'Invalid order data' })
  @ApiNotFoundResponse({ description: 'Product not found' })
  async notifyShopkeepersOnOrder(
    @Body() body: any,
  ): Promise<Order> {
    return await this.ordersService.notifyShopkeepersOnOrder(body);
  }

  @Roles(Role.Admin, Role.Manager, Role.Sales)
  @Get('/sales')
  // @ApiUnauthorizedResponse({ description: 'User not logged in' })
  // @ApiForbiddenResponse({ description: 'User not authorized' })
  @ApiOkResponse({ type: [Order], description: 'List of all sales' })
  async getSales(@ReqUser() user: User): Promise<Order[]> {
    const sales = await this.ordersService.getSales();
    if (user?.role !== Role.Sales) return sales;
    // o lojista só vê as vendas da(s) sua(s) loja(s)
    const mine = await this.shopOrderIds(user);
    return sales.filter((o) => mine.has(Number(o.id)));
  }
  @Roles(Role.Admin, Role.Manager, Role.Sales)
  @Get()
  // @ApiUnauthorizedResponse({ description: 'User not logged in' })
  // @ApiForbiddenResponse({ description: 'User not authorized' })
  @ApiOkResponse({ type: [Order], description: 'List of all orders' })
  async getOrders(@Query() filters: OrderFilterDto, @ReqUser() user: User): Promise<Order[]> {
    const orders = await this.ordersService.getOrders(filters);
    if (user?.role !== Role.Sales) return orders;
    // o lojista só vê as encomendas com produtos da(s) sua(s) loja(s)
    const mine = await this.shopOrderIds(user);
    return orders.filter((o) => mine.has(Number(o.id)));
  }

  /** Pendentes por assumir (alarme do admin) */
  @Roles(Role.Admin, Role.Manager)
  @Get('/unclaimed')
  getUnclaimed() {
    return this.ordersService.getUnclaimed();
  }

  /** Assumir a encomenda; takeOver=true passa-a de outra pessoa para mim */
  @Roles(Role.Admin, Role.Manager)
  @Post('/:id/claim')
  claim(@Param('id', ParseIntPipe) id: number, @ReqUser() user: User, @Body() body: { takeOver?: boolean }) {
    return this.ordersService.claimOrder(id, user, !!body?.takeOver);
  }

  @Roles(Role.Admin, Role.Manager)
  @Post('/:id/release')
  release(@Param('id', ParseIntPipe) id: number, @ReqUser() user: User) {
    return this.ordersService.releaseOrder(id, user);
  }

  @Roles(Role.Admin, Role.Manager)
  @Get('/by-email')
  @ApiOkResponse({ type: [Order], description: "List of a customer's orders by email" })
  @ApiQuery({ name: 'email', required: true, type: String })
  async getOrdersByEmail(@Query('email') email: string): Promise<Order[]> {
    return this.ordersService.getOrdersByEmail(email);
  }

  @Roles(Role.Admin, Role.Manager, Role.Sales, Role.Customer)
  @Get('/my')
  // @ApiUnauthorizedResponse({ description: 'User not logged in' })
  // @ApiForbiddenResponse({ description: 'User not authorized' })
  @ApiOkResponse({
    type: [Order],
    description: "List of current user's orders",
  })
  async getUserOrders(@ReqUser() user: User): Promise<Order[]> {
    return await this.ordersService.getUserOrders(user.id);
  }

  @Roles(Role.Admin, Role.Manager, Role.Sales, Role.Customer)
  @Get('/:id')
  @ApiNotFoundResponse({ description: 'Order not found' })
  // @ApiUnauthorizedResponse({ description: 'User not logged in' })
  // @ApiForbiddenResponse({ description: 'User not authorized' })
  @ApiOkResponse({ type: Order, description: 'Order with given id' })
  async getOrder(
    @ReqUser() user: User,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<Order> {
    const checkUser = await this.ordersService.checkOrderUser(user.id, id);
    if (!checkUser && user.role === Role.Customer) {
      throw new ForbiddenException();
    }
    // o lojista só abre encomendas com produtos da(s) sua(s) loja(s)
    if (user.role === Role.Sales && !checkUser && !(await this.shopOrderIds(user)).has(id)) {
      throw new ForbiddenException();
    }
    return await this.ordersService.getOrder(id);
  }

  // alterar encomendas é da equipa Encontrar; o lojista aceita/recusa pela app da loja
  @Roles(Role.Admin, Role.Manager)
  @Patch('/:id')
  @ApiBadRequestResponse({ description: 'Invalid order data' })
  @ApiNotFoundResponse({ description: 'Order not found' })
  // @ApiUnauthorizedResponse({ description: 'User not logged in' })
  // @ApiForbiddenResponse({ description: 'User not authorized' })
  @ApiOkResponse({ type: Order, description: 'Order updated' })
  async updateOrder(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: OrderUpdateDto,
  ): Promise<Order> {
    if (body?.status) {
      const current = await this.ordersService.getOrder(id);
      const allowed = ORDER_TRANSITIONS[current.status] || [];
      if (body.status !== current.status && !allowed.includes(body.status)) {
        throw new BadRequestException(`Não é possível passar a encomenda de "${current.status}" para "${body.status}".`);
      }
    }
    return await this.ordersService.updateOrder(id, body);
  }
}
