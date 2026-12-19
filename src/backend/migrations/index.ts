import type { Migration } from '../migrator.js';
import { baselineMigration } from './0001-baseline.js';
import { normalizeStoredTimesMigration } from './0002-normalize-stored-times.js';
import { removeReservedTagsMigration } from './0003-remove-reserved-tags.js';

/**
 * Ordered migration list. Append new migrations with the next version; never
 * edit a migration that has already been applied to a shared database.
 */
export const MIGRATIONS: readonly Migration[] = [
  baselineMigration,
  normalizeStoredTimesMigration,
  removeReservedTagsMigration,
];
