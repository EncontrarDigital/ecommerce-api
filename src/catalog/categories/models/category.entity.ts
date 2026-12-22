import {
  AfterInsert,
  AfterLoad,
  AfterUpdate,
  Column,
  Entity,
  JoinTable,
  ManyToMany,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { mediaUrl } from '../../../local-files/media-url';
import { Product } from '../../products/models/product.entity';
import { CategoryGroup } from './category-group.entity';
import { CategoryPhoto } from '../category-photos/models/category-photo.entity';

@Entity('categories')
export class Category {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  name: string;

  @Column({ nullable: true })
  name_en?: string;

  @Column()
  description: string;

  @Column({ nullable: true, type: 'text' })
  description_en?: string;

  @Column({ nullable: true })
  slug?: string;

  @Column({ nullable: true })
  seo_slug?: string;

  /** Imagem da categoria usada pelo website e pelas apps (caminho no bucket do Supabase, ex.: categories/123-home_items.png) */
  @Column({ name: 'icon_path', type: 'varchar', length: 255, nullable: true })
  icon_path?: string | null;

  /** Endereço completo da imagem da categoria (não é coluna) */
  iconUrl?: string | null;

  @AfterLoad()
  @AfterInsert()
  @AfterUpdate()
  setMediaUrls() {
    this.iconUrl = mediaUrl(this.icon_path);
  }

  @Column({ type: 'double precision', default: 0 })
  service_fee: number;

  /** Desativada pelo admin: não aparece nas apps nem no website (subcategorias incluídas) */
  @Column({ default: true })
  active: boolean;

  /** Com a categoria desativada, esconder também os produtos que só existem nela */
  @Column({ name: 'hide_products', default: true })
  hideProducts: boolean;
  
  @ManyToOne(() => Category, (category) => category.childCategories, {
    onDelete: 'SET NULL',
    nullable: true,
  })
  parentCategory?: Category;

  @OneToMany(() => Category, (category) => category.parentCategory, {
    onDelete: 'SET NULL',
  })
  childCategories: Category[];

  @OneToMany(() => CategoryPhoto, (photo) => photo.category, {
    cascade: true,
    eager: true,
  })
  photos: CategoryPhoto[];

  @ManyToMany(
    () => CategoryGroup,
    (categoryGroup) => categoryGroup.categories,
    { eager: true, onDelete: 'CASCADE' },
  )
  @JoinTable()
  groups: CategoryGroup[];

  @ManyToMany(() => Product, {
    cascade: true,
    onDelete: 'CASCADE',
  })
  @JoinTable()
  products: Product[];
}
