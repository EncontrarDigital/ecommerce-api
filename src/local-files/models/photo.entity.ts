import { AfterInsert, AfterLoad, AfterUpdate, Column, PrimaryGeneratedColumn } from 'typeorm';
import { mediaUrl } from '../media-url';

export abstract class Photo {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  path: string;

  @Column()
  mimeType: string;

  @Column()
  thumbnailPath: string;

  @Column({ nullable: true })
  placeholderBase64: string;

  /** Endereços completos (não são colunas): os clientes usam estes, nunca montam o endereço */
  url?: string | null;
  thumbnailUrl?: string | null;

  @AfterLoad()
  @AfterInsert()
  @AfterUpdate()
  setMediaUrls() {
    this.url = mediaUrl(this.path);
    this.thumbnailUrl = mediaUrl(this.thumbnailPath) ?? this.url;
  }
}
