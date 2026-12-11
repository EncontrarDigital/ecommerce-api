import {
  Body,
  Controller,
  ForbiddenException,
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

@ApiTags('orders')
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly idempotency: OrderIdempotencyService,
  ) {}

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
  async getSales(): Promise<Order[]> {
    return this.ordersService.getSales();
  }
  @Roles(Role.Admin, Role.Manager, Role.Sales)
  @Get()
  // @ApiUnauthorizedResponse({ description: 'User not logged in' })
  // @ApiForbiddenResponse({ description: 'User not authorized' })
  @ApiOkResponse({ type: [Order], description: 'List of all orders' })
  async getOrders(@Query() filters: OrderFilterDto): Promise<Order[]> {
    return this.ordersService.getOrders(filters);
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

  @Roles(Role.Admin, Role.Manager, Role.Sales)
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
    return await this.ordersService.getOrder(id);
  }

  @Roles(Role.Admin, Role.Manager, Role.Sales)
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
    return await this.ordersService.updateOrder(id, body);
  }
}
