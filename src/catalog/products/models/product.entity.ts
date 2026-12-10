import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Attribute } from './attribute.entity';
import { ProductPhoto } from '../product-photos/models/product-photo.entity';
import { ProductRating } from '../../product-ratings/models/product-rating.entity';
import { Shop } from 'src/catalog/shops/models/shop.entity';

@Entity('products')
export class Product {
  @PrimaryGeneratedColumn()
  id: number;

  @CreateDateColumn()
  created: Date;

  @UpdateDateColumn()
  updated: Date;

  @Column()
  name: string;

  @Column({ nullable: true })
  name_en?: string;

  @Column({ type: 'double precision', nullable: true })
  price: number;

  @Column({ type: 'double precision', nullable: true })
  purchasePrice: number;

  @Column({ default: true })
  visible: boolean;

  /**
   * Aprovação pela equipa Encontrar. Produtos criados por lojistas entram como 'pending'
   * e só aparecem no website/apps depois de 'approved'. Ver product-approval.ts.
   */
  @Column({ name: 'approval_status', type: 'varchar', length: 10, default: 'approved' })
  approvalStatus: 'pending' | 'approved' | 'rejected';

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason?: string | null;

  @Column({ name: 'approved_by_id', type: 'int', nullable: true })
  approvedById?: number | null;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt?: Date | null;

  @Column()
  description: string;

  @Column({ nullable: true, type: 'text' })
  description_en?: string;

  @Column()
  stock: number;

  @OneToMany(() => Attribute, (attribute) => attribute.product, {
    eager: true,
    onDelete: 'CASCADE',
    cascade: true,
  })
  attributes: Attribute[];

  @OneToMany(() => ProductPhoto, (photo) => photo.product, {
    eager: true,
    onDelete: 'CASCADE',
    cascade: true,
  })
  photos: ProductPhoto[];

  @Column({ default: '' })
  photosOrder: string;
  
  @Column({ default: 0 })
  comission: number;

  @Column({ 
    type: 'varchar', 
    length: 20, 
    default: 'unidade',
    comment: 'Unidade de medida: kg, g, litro, ml, unidade, pacote, caixa' 
  })
  unit: string;

  @Column({ 
    type: 'int', 
    default: 1,
    comment: 'Quantidade mínima que pode ser encomendada' 
  })
  minimumOrderQuantity: number;

  @OneToMany(() => ProductRating, (rating) => rating.product, {
    onDelete: 'CASCADE',
    cascade: true,
  })
  ratings: ProductRating[];

  @ManyToOne(() => Shop, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'shopId' })
  shop: Shop;
  
  @Column({ nullable: true })
  shopId: number;

  // Virtual fields for promotions (not stored in database)
  hasActivePromotion?: boolean;
  promotionalPrice?: number;
  originalPrice?: number;
  discountPercentage?: number;
  activePromotion?: {
    id: number;
    name: string;
    slug: string;
    endDate: Date;
  };
}
