import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, db } from '../src/db/client.js';

/** Migración 0015: `one_by_one` pasa a `draw_mode` y los bloques 1 a 1 de antes (también uno a medias) siguen 1 a 1. */

afterAll(closeDb);

const migration = readFileSync(new URL('../drizzle/0015_bloques_modo.sql', import.meta.url), 'utf8');

describe('migración 0015', () => {
    it('un bloque 1 a 1 de antes queda uno_a_uno, incluido uno a medias', async () => {
        class Rollback extends Error {}
        let modes: { id: string; draw_mode: string }[] = [];
        let columns: string[] = [];
        await db
            .transaction(async (tx) => {
                // Una tabla temporal con la forma de antes de la migración (tapa a la real durante la transacción).
                await tx.execute(
                    sql`create temp table raffle_blocks (id text primary key, status text not null, one_by_one boolean not null default false) on commit drop`
                );
                await tx.execute(sql`insert into raffle_blocks (id, status, one_by_one) values
                    ('normal', 'pendiente', false),
                    ('normal-sorteado', 'sorteado', false),
                    ('1a1-pendiente', 'pendiente', true),
                    ('1a1-a-medias', 'pendiente', true),
                    ('1a1-sorteado', 'sorteado', true)`);
                for (const statement of migration.split('--> statement-breakpoint')) {
                    await tx.execute(sql.raw(statement));
                }
                modes = (await tx.execute(sql`select id, draw_mode from raffle_blocks order by id`)).rows as typeof modes;
                columns = (
                    (await tx.execute(
                        sql`select column_name from information_schema.columns where table_name = 'raffle_blocks' and table_schema like 'pg_temp%'`
                    )).rows as { column_name: string }[]
                ).map((row) => row.column_name);
                await expect(tx.execute(sql`update raffle_blocks set draw_mode = 'otro'`)).rejects.toThrow();
                throw new Rollback();
            })
            .catch((error: unknown) => {
                if (!(error instanceof Rollback)) throw error;
            });
        expect(Object.fromEntries(modes.map((row) => [row.id, row.draw_mode]))).toEqual({
            normal: 'completo',
            'normal-sorteado': 'completo',
            '1a1-pendiente': 'uno_a_uno',
            '1a1-a-medias': 'uno_a_uno',
            '1a1-sorteado': 'uno_a_uno'
        });
        expect(columns).not.toContain('one_by_one');
        expect(columns).toContain('draw_mode');
    });
});
