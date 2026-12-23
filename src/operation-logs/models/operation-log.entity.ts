import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

@Entity()
export class OperationLog {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  userId: number;

  @Column()
  action: string;

  @Column()
  entity: string;

  @Column({ nullable: true })
  entityId: string;

  @Column({ nullable: true })
  description?: string;

  // Registos antigos gravaram o token do dispositivo nos params: esconde-o na leitura.
  @Column({
    type: 'json',
    nullable: true,
    transformer: {
      to: (v: any) => v,
      from: (v: any) =>
        v?.params?.token && v.params.token !== '***'
          ? { ...v, params: { ...v.params, token: '***' } }
          : v,
    },
  })
  details: any;

  @CreateDateColumn()
  timestamp: Date;
} 