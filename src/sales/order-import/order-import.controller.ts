import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ReqUser } from '../../auth/decorators/user.decorator';
import { SessionAuthGuard } from '../../auth/guards/session-auth.guard';
import { Role } from '../../users/models/role.enum';
import { User } from '../../users/models/user.entity';
import { OrderImportRequestDto } from './dto/order-import.dto';
import { OrderImportService } from './order-import.service';

/** Importação de encomendas por Excel (marketplace): só admin e manager */
@ApiTags('orders')
@Controller('orders/import')
@UseGuards(SessionAuthGuard)
@Roles(Role.Admin, Role.Manager)
export class OrderImportController {
  constructor(private readonly service: OrderImportService) {}

  /** Zonas, produtos e métodos de pagamento atuais para gerar o template */
  @Get('template-data')
  templateData() {
    return this.service.templateData();
  }

  /** Valida o ficheiro e devolve as encomendas agrupadas com totais e erros (não grava nada) */
  @Post('preview')
  @HttpCode(200)
  preview(@Body() body: OrderImportRequestDto) {
    return this.service.preview(body.rows);
  }

  /** Cria as encomendas (só se não houver erros) */
  @Post()
  import(@Body() body: OrderImportRequestDto, @ReqUser() user: User) {
    return this.service.import(body.rows, user?.email);
  }
}
