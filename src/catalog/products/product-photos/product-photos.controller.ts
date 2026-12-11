import {
  Controller,
  Delete,
  FileTypeValidator,
  Get,
  MaxFileSizeValidator,
  Param,
  ParseBoolPipe,
  ParseFilePipe,
  ParseIntPipe,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Roles } from '../../../auth/decorators/roles.decorator';
import { Role } from '../../../users/models/role.enum';
import { Product } from '../models/product.entity';
import { FileInterceptor } from '@nestjs/platform-express';
import { ProductPhotosService } from './product-photos.service';
import { fileBodySchema } from '../../../local-files/models/file-body.schema';
import { fileResponseSchema } from '../../../local-files/models/file-response.schema';
import { Response } from 'express';
import { FileDTO } from 'src/local-files/upload.dto';
import { memoryStorage } from 'multer';
import { DataSource } from 'typeorm';
import { ReqUser } from '../../../auth/decorators/user.decorator';
import { User } from '../../../users/models/user.entity';
import { assertCanEditProduct } from '../product-ownership';

@ApiTags('products')
@Controller('products/:id')
export class ProductPhotosController {
  constructor(private productPhotosService: ProductPhotosService, private readonly db: DataSource) { }

  @Get('photos/:photoId')
  @ApiOkResponse({
    schema: fileResponseSchema,
    description: 'Product photo with given id',
  })
  @ApiProduces('image/*')
  @ApiNotFoundResponse({ description: 'Product photo not found' })
  async getProductPhoto(
    @Param('id', ParseIntPipe) id: number,
    @Param('photoId', ParseIntPipe) photoId: number,
    @Res() res: Response,
    @Query('thumbnail') thumbnail?: string,
  ) {
    // Converter string para boolean, default false
    const useThumbnail = thumbnail === 'true';

    const result = await this.productPhotosService.getProductPhoto(
      id,
      photoId,
      useThumbnail,
    );

    const fileBuffer = await result.arrayBuffer();
    const byteArray = new Uint8Array(fileBuffer);

    res.set({
      'Content-Type': 'image/png',
      'Content-Disposition': 'inline',
      'Cache-Control': 'public, max-age=86400',
    });

    res.send(Buffer.from(byteArray));
  }

  @Roles(Role.Admin, Role.Manager, Role.Sales)
  @Post('photos')
  @ApiUnauthorizedResponse({ description: 'User not logged in' })
  @ApiForbiddenResponse({ description: 'User not authorized' })
  @ApiNotFoundResponse({ description: 'Product not found' })
  @ApiCreatedResponse({ type: Product, description: 'Product photo added' })
  @ApiBody({ schema: fileBodySchema })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(), // <- GARANTE o buffer disponível
    }),
  )
  async addProductPhoto(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File, // ← Tipo real
    @ReqUser() user: User,
  ): Promise<Product> {
    await assertCanEditProduct(this.db, id, user);
    const fileDTO: FileDTO = {
      fieldname: file.fieldname,
      originalname: file.originalname,
      mimetype: file.mimetype,
      buffer: file.buffer,
      size: file.size,
    };
    return await this.productPhotosService.addProductPhoto(id, fileDTO);
  }


  @Roles(Role.Admin, Role.Manager, Role.Sales)
  @Delete('photos/:photoId')
  @ApiUnauthorizedResponse({ description: 'User not logged in' })
  @ApiForbiddenResponse({ description: 'User not authorized' })
  @ApiNotFoundResponse({ description: 'Product not found' })
  @ApiOkResponse({ type: Product, description: 'Product photo deleted' })
  async deleteProductPhoto(
    @Param('id', ParseIntPipe) id: number,
    @Param('photoId', ParseIntPipe) photoId: number,
    @ReqUser() user: User,
  ): Promise<Product> {
    await assertCanEditProduct(this.db, id, user);
    return await this.productPhotosService.deleteProductPhoto(id, photoId);
  }
}
