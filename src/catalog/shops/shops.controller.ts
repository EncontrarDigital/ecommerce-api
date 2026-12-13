import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { Role } from '../../users/models/role.enum';
import { ShopCreateDto } from './dto/shop-create.dto';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ReqUser } from '../../auth/decorators/user.decorator';
import { User } from '../../users/models/user.entity';
import { ShopUpdateDto } from './dto/shop-update.dto';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Shop } from './models/shop.entity';
import { ShopsService } from './shops.service';
import { ShopMarginService } from './margin/shop-margin.service';
import { ShopMarginUpdateDto } from './margin/shop-margin-update.dto';

@ApiTags('shops')
@Controller('shops')
export class ShopsController {
  constructor(
    private readonly shopsService: ShopsService,
    private readonly shopMargin: ShopMarginService,
  ) {}

  /** Margem de lucro da loja (só equipa interna) */
  @Roles(Role.Admin, Role.Manager)
  @Get(':id/margin')
  async getMargin(@Param('id', ParseIntPipe) id: number) {
    return this.shopMargin.info(id);
  }

  @Roles(Role.Admin, Role.Manager)
  @Patch(':id/margin')
  async updateMargin(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ShopMarginUpdateDto,
  ) {
    return this.shopMargin.update(id, body.commissionPct ?? null, !!body.recalculate);
  }

  @Roles(Role.Admin)
  @Post()
  @ApiCreatedResponse({ type: Shop, description: 'Shop created' })
  @ApiBadRequestResponse({ description: 'Invalid shop data' })
  @ApiNotFoundResponse({ description: 'Product not found' })
  async createShop(
    @ReqUser() user: User | null,
    @Body() body: ShopCreateDto,
  ): Promise<Shop> {
    return await this.shopsService.createShop(body);
  }

  @Get()
  // @Roles(Role.Admin)
  // @ApiUnauthorizedResponse({ description: 'User not logged in' })
  // @ApiForbiddenResponse({ description: 'User not authorized' })
  @ApiOkResponse({ type: [Shop], description: 'List of all shops' })
  async getShops(): Promise<Shop[]> {
    return this.shopsService.getShops();
  }

  @Get(':id')
  @ApiOkResponse({ type: Shop, description: 'Shop by id' })
  @ApiNotFoundResponse({ description: 'Shop not found' })
  async getShopById(@Param('id', ParseIntPipe) id: number): Promise<Shop> {
    return this.shopsService.getShop(id);
  }

  @Roles(Role.Admin)
  @Patch('/:id')
  @ApiBadRequestResponse({ description: 'Invalid shop data' })
  @ApiNotFoundResponse({ description: 'Shop not found' })
  // @ApiUnauthorizedResponse({ description: 'User not logged in' })
  // @ApiForbiddenResponse({ description: 'User not authorized' })
  @ApiOkResponse({ type: Shop, description: 'Shop updated' })
  async updateShop(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ShopUpdateDto,
  ): Promise<Shop> {
    return await this.shopsService.updateShop(id, body);
  }
}
