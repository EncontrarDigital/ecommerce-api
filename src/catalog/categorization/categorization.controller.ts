import { Body, Controller, Get, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsInt } from 'class-validator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { Role } from '../../users/models/role.enum';
import { CategorizationService } from './categorization.service';

class AssignDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  productIds: number[];

  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(20)
  @IsInt({ each: true })
  categoryIds: number[];
}

class SetCategoriesDto {
  @IsArray()
  @ArrayMaxSize(20)
  @IsInt({ each: true })
  categoryIds: number[];
}

/** Categorizar produtos no admin (separador "Sem categoria" e ficha do produto). */
@ApiTags('categorization')
@Controller('categorization')
@Roles(Role.Admin, Role.Manager)
export class CategorizationController {
  constructor(private readonly service: CategorizationService) {}

  @Get('categories')
  categories() {
    return this.service.categories();
  }

  @Get('suggestions')
  suggestions() {
    return this.service.suggestions();
  }

  @Post('assign')
  assign(@Body() body: AssignDto) {
    return this.service.assign(body.productIds, body.categoryIds);
  }

  @Get('products/:id')
  productCategories(@Param('id', ParseIntPipe) id: number) {
    return this.service.productCategories(id);
  }

  @Put('products/:id')
  setProductCategories(@Param('id', ParseIntPipe) id: number, @Body() body: SetCategoriesDto) {
    return this.service.setProductCategories(id, body.categoryIds);
  }
}
