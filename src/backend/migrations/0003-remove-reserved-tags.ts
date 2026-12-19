import { TODO_RESERVED_TAGS } from '../../domain/todo.js';
import type { Migration } from '../migrator.js';

/**
 * System tags are derived from todo state and must never be stored. Older
 * versions could persist them in todo_tags; remove any such rows once.
 */
export const removeReservedTagsMigration: Migration = {
  version: 3,
  name: 'remove_reserved_tags',
  async up(client) {
    await client.query('DELETE FROM todo_tags WHERE tag = ANY($1::text[])', [
      [...TODO_RESERVED_TAGS],
    ]);
  },
};
