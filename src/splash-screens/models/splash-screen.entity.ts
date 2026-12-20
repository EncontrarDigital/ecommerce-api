import {
  AfterInsert,
  AfterLoad,
  AfterUpdate,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { mediaUrl } from '../../local-files/media-url';

@Entity('splash_screens')
export class SplashScreen {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ length: 255 })
  title: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({ name: 'image_url', length: 500 })
  imageUrl: string;

  /** Endereço completo da imagem (não é coluna) */
  imageSrc?: string | null;

  @AfterLoad()
  @AfterInsert()
  @AfterUpdate()
  setMediaUrls() {
    this.imageSrc = mediaUrl(this.imageUrl);
  }

  @Column({ default: 0 })
  order: number;

  @Column({ default: 3000 })
  duration: number;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
