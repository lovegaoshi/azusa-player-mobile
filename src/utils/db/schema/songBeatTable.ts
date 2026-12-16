import { int, sqliteTable, text } from 'drizzle-orm/sqlite-core';

const table = sqliteTable('song-beat-table', {
  id: int().primaryKey({ autoIncrement: true }),
  songcid: text().unique().notNull(),
  beat: text().notNull(),
  /** Per-second RMS energy (linear amplitude, JSON number[]) from the
   *  beat-detection pass. Nullable: rows written before energy existed
   *  (and detections that produced no energy) have none. */
  energy: text(),
});

export default table;
