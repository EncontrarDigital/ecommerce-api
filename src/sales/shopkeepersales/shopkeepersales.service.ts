import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ShopkeeperSale } from './shopkeepersale.entity';
import { ShopkeeperSaleCreateDto } from './dto/shopkeepersale-create.dto';
import { ShopkeeperSaleUpdateDto } from './dto/shopkeepersale-update.dto';
import { Shop } from '../../catalog/shops/models/shop.entity';
import { Product } from '../../catalog/products/models/product.entity';
import { User } from '../../users/models/user.entity';
import { ShopkeeperSaleFilterDto } from './dto/shopkeepersale-filter.dto';
import { Between } from 'typeorm';
import { ShopkeeperSaleProduct } from './shopkeepersale-product.entity';

@Injectable()
export class ShopkeeperSalesService {
  constructor(
    @InjectRepository(ShopkeeperSale)
    private readonly shopkeeperSalesRepository: Repository<ShopkeeperSale>,
    @InjectRepository(Shop)
    private readonly shopRepository: Repository<Shop>,
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
  ) {}

  async create(createDto: ShopkeeperSaleCreateDto): Promise<ShopkeeperSale> {
    const shop = await this.shopRepository.findOne({ where: { id: createDto.shopId } });
    if (!shop) throw new NotFoundException('Shop not found');
    const sale = this.shopkeeperSalesRepository.create({
      order_number: createDto.order_number,
      shop,
    });
    const savedSale = await this.shopkeeperSalesRepository.save(sale);
    // Create ShopkeeperSaleProduct entries
    const saleProducts: ShopkeeperSaleProduct[] = [];
    for (const p of createDto.products) {
      const product = await this.productRepository.findOne({ where: { id: p.productId } });
      if (!product) throw new NotFoundException(`Product with id ${p.productId} not found`);
      const saleProduct = new ShopkeeperSaleProduct();
      saleProduct.shopkeeperSale = savedSale;
      saleProduct.product = product;
      saleProduct.quantity = p.quantity;
      saleProducts.push(saleProduct);
    }
    await Promise.all(saleProducts.map(sp => this.shopkeeperSalesRepository.manager.save(sp)));
    return this.findOne(savedSale.id);
  }

  async createForUser(user: User, createDto: ShopkeeperSaleCreateDto): Promise<ShopkeeperSale> {
    const shop = await this.shopRepository.findOne({ where: { user: { id: user.id } } });
    if (!shop) throw new NotFoundException('User does not have a shop');
    const sale = this.shopkeeperSalesRepository.create({
      order_number: createDto.order_number,
      shop,
    });
    const savedSale = await this.shopkeeperSalesRepository.save(sale);
    // Create ShopkeeperSaleProduct entries
    const saleProducts: ShopkeeperSaleProduct[] = [];
    for (const p of createDto.products) {
      const product = await this.productRepository.findOne({ where: { id: p.productId } });
      if (!product) throw new NotFoundException(`Product with id ${p.productId} not found`);
      const saleProduct = new ShopkeeperSaleProduct();
      saleProduct.shopkeeperSale = savedSale;
      saleProduct.product = product;
      saleProduct.quantity = p.quantity;
      saleProducts.push(saleProduct);
    }
    await Promise.all(saleProducts.map(sp => this.shopkeeperSalesRepository.manager.save(sp)));
    return this.findOne(savedSale.id);
  }

  async findAll(filters?: ShopkeeperSaleFilterDto): Promise<ShopkeeperSale[]> {
    const query = this.shopkeeperSalesRepository.createQueryBuilder('sale')
      .leftJoinAndSelect('sale.shop', 'shop')
      .leftJoinAndSelect('sale.products', 'saleProduct')
      .leftJoinAndSelect('saleProduct.product', 'product');

    if (filters?.orderNumber) {
      query.andWhere('sale.order_number ILIKE :orderNumber', { orderNumber: `%${filters.orderNumber}%` });
    }
    if (filters?.productName) {
      query.andWhere('product.name ILIKE :productName', { productName: `%${filters.productName}%` });
    }
    if (filters?.productId) {
      query.andWhere('product.id = :productId', { productId: filters.productId });
    }
    if (filters?.startDate || filters?.endDate) {
      if (filters.startDate) {
        const startDate = new Date(filters.startDate);
        startDate.setHours(0, 0, 0, 0);
        query.andWhere('sale.created >= :startDate', { startDate });
      }
      if (filters.endDate) {
        const endDate = new Date(filters.endDate);
        endDate.setHours(23, 59, 59, 999);
        query.andWhere('sale.created <= :endDate', { endDate });
      }
    }

    return query.getMany();
  }

  async findOne(id: number): Promise<ShopkeeperSale> {
    const sale = await this.shopkeeperSalesRepository.findOne({ where: { id }, relations: ['shop', 'products'] });
    if (!sale) throw new NotFoundException('ShopkeeperSale not found');
    return sale;
  }

  async update(id: number, updateDto: ShopkeeperSaleUpdateDto): Promise<ShopkeeperSale> {
    const sale = await this.findOne(id);
    if (updateDto.shopId) {
      const shop = await this.shopRepository.findOne({ where: { id: updateDto.shopId } });
      if (!shop) throw new NotFoundException('Shop not found');
      sale.shop = shop;
    }
    if (updateDto.order_number !== undefined) sale.order_number = updateDto.order_number;
    await this.shopkeeperSalesRepository.save(sale);
    // Update products if provided
    if (updateDto.products) {
      // Remove existing products
      await this.shopkeeperSalesRepository.manager.delete(ShopkeeperSaleProduct, { shopkeeperSale: sale });
      // Add new products
      const saleProducts: ShopkeeperSaleProduct[] = [];
      for (const p of updateDto.products) {
        const product = await this.productRepository.findOne({ where: { id: p.productId } });
        if (!product) throw new NotFoundException(`Product with id ${p.productId} not found`);
        const saleProduct = new ShopkeeperSaleProduct();
        saleProduct.shopkeeperSale = sale;
        saleProduct.product = product;
        saleProduct.quantity = p.quantity;
        saleProducts.push(saleProduct);
      }
      await Promise.all(saleProducts.map(sp => this.shopkeeperSalesRepository.manager.save(sp)));
    }
    return this.findOne(sale.id);
  }

  async remove(id: number): Promise<void> {
    const sale = await this.findOne(id);
    await this.shopkeeperSalesRepository.remove(sale);
  }

  /**
   * Vendas da loja do utilizador, a partir das encomendas reais (order_items dos produtos da loja).
   * A tabela shopkeeper_sales nunca chegou a ser preenchida, por isso o relatório estava sempre vazio.
   * Fora: canceladas, falhadas, reembolsadas e checkouts online à espera de pagamento.
   * Formato igual ao anterior (order_number, created, products[{ product, quantity }]) + estado e valores.
   */
  async findAllForUser(user: User, filters?: ShopkeeperSaleFilterDto): Promise<any[]> {
    const shop = await this.shopRepository.findOne({ where: { user: { id: user.id } } });
    if (!shop) throw new NotFoundException('User does not have a shop');

    const where: string[] = [
      'p."shopId" = $1',
      `o.status NOT IN ('cancelled', 'failed', 'refunded')`,
      `NOT (o.status = 'pending' AND COALESCE(pay."paymentStatus", '') = 'awaiting_payment')`,
    ];
    const params: any[] = [shop.id];
    const add = (sql: string, value: any) => {
      params.push(value);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (filters?.orderNumber) add('o.order_number ILIKE ?', `%${filters.orderNumber}%`);
    if (filters?.productName) add('p.name ILIKE ?', `%${filters.productName}%`);
    if (filters?.productId) add('p.id = ?', Number(filters.productId));
    if (filters?.startDate) {
      const d = new Date(filters.startDate);
      d.setHours(0, 0, 0, 0);
      add('o.created >= ?', d);
    }
    if (filters?.endDate) {
      const d = new Date(filters.endDate);
      d.setHours(23, 59, 59, 999);
      add('o.created <= ?', d);
    }

    const rows: any[] = await this.shopRepository.manager.query(
      `SELECT o.id AS "orderId", o.order_number, o.created, o.status,
              p.id AS "productId", p.name AS "productName", p."purchasePrice",
              oi.quantity, oi.price
         FROM order_items oi
         JOIN products p ON p.id = oi."productId"
         JOIN orders o ON o.id = oi."orderId"
         LEFT JOIN order_payments pay ON pay.id = o."paymentId"
        WHERE ${where.join(' AND ')}
        ORDER BY o.created DESC`,
      params,
    );

    const byOrder = new Map<number, any>();
    for (const r of rows) {
      let sale = byOrder.get(r.orderId);
      if (!sale) {
        sale = { id: r.orderId, order_number: r.order_number || `#${r.orderId}`, created: r.created, status: r.status, products: [] };
        byOrder.set(r.orderId, sale);
      }
      sale.products.push({
        product: { id: r.productId, name: r.productName },
        quantity: Number(r.quantity),
        price: Number(r.price),
        // o que a loja recebe por unidade (preço de compra; a diferença é a comissão)
        purchasePrice: r.purchasePrice != null ? Number(r.purchasePrice) : null,
      });
    }
    return [...byOrder.values()];
  }
} 