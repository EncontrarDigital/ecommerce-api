import { MigrationInterface, QueryRunner } from 'typeorm';

/** Notas de versão: notas, linhas (público e permissão) e quem já viu cada nota */
export class CreateReleaseNotes1781700000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS release_notes (
        id serial PRIMARY KEY,
        title varchar(160) NOT NULL,
        version varchar(32),
        platforms text[] NOT NULL DEFAULT '{}',
        status varchar(16) NOT NULL DEFAULT 'draft',
        show_on_open boolean NOT NULL DEFAULT true,
        source varchar(16) NOT NULL DEFAULT 'manual',
        commits jsonb,
        created_by integer,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        published_at timestamptz
      );`);
    await q.query(`
      CREATE TABLE IF NOT EXISTS release_note_items (
        id serial PRIMARY KEY,
        note_id integer NOT NULL REFERENCES release_notes(id) ON DELETE CASCADE,
        kind varchar(16) NOT NULL DEFAULT 'new',
        text varchar(400) NOT NULL,
        audience varchar(16) NOT NULL DEFAULT 'team',
        permission varchar(160),
        position integer NOT NULL DEFAULT 0
      );`);
    await q.query(`CREATE INDEX IF NOT EXISTS release_note_items_note ON release_note_items(note_id);`);
    await q.query(`
      CREATE TABLE IF NOT EXISTS release_note_views (
        note_id integer NOT NULL REFERENCES release_notes(id) ON DELETE CASCADE,
        viewer varchar(120) NOT NULL,
        seen_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (note_id, viewer)
      );`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS release_note_views;`);
    await q.query(`DROP TABLE IF EXISTS release_note_items;`);
    await q.query(`DROP TABLE IF EXISTS release_notes;`);
  }
}
