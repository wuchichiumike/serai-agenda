/**
 * 年视图查询（docs/04 §3）。
 */

import type { DatabaseSync } from 'node:sqlite';
import {
  YEAR_MAX,
  YEAR_MIN,
  type ListItem,
  type Movie,
  type Reading,
  type YearView,
} from '@serai-agenda/shared';
import { AppError } from '../errors.js';
import { yearStats } from './stats.js';

type ListRow = {
  id: string;
  year: number;
  list: string;
  text: string;
  city: string;
  done: number;
  position: number;
};
type ReadRow = {
  id: string;
  year: number;
  title: string;
  author: string;
  rate: number;
  note: string;
  position: number;
};
type MovieRow = {
  id: string;
  year: number;
  title: string;
  released: string;
  rate: number;
  note: string;
  position: number;
};

export function getYearView(db: DatabaseSync, year: number): YearView {
  if (!Number.isInteger(year) || year < YEAR_MIN || year > YEAR_MAX) {
    throw new AppError('ValidationError', '年份超出范围');
  }
  const y = db
    .prepare(
      'SELECT plan_rate, notes, sentence, moments, moments_rate FROM years WHERE year = ?',
    )
    .get(year) as
    | {
        plan_rate: number;
        notes: string;
        sentence: string;
        moments: string;
        moments_rate: number;
      }
    | undefined;

  const lists = db
    .prepare(
      'SELECT id, year, list, text, city, done, position FROM list_items WHERE year = ? ORDER BY position ASC',
    )
    .all(year) as ListRow[];
  const readings = db
    .prepare(
      'SELECT id, year, title, author, rate, note, position FROM readings WHERE year = ? ORDER BY position ASC',
    )
    .all(year) as ReadRow[];
  const movies = db
    .prepare(
      'SELECT id, year, title, released, rate, note, position FROM movies WHERE year = ? ORDER BY position ASC',
    )
    .all(year) as MovieRow[];

  const toListItem = (r: ListRow): ListItem => ({
    id: r.id,
    year: r.year,
    list: r.list as ListItem['list'],
    text: r.text,
    city: r.city,
    done: r.done === 1,
    position: r.position,
  });

  return {
    year,
    planRate: y?.plan_rate ?? 0,
    notes: y?.notes ?? '',
    sentence: y?.sentence ?? '',
    moments: y?.moments ?? '',
    momentsRate: y?.moments_rate ?? 0,
    wish: lists.filter((r) => r.list === 'wish').map(toListItem),
    travel: lists.filter((r) => r.list === 'travel').map(toListItem),
    shopping: lists.filter((r) => r.list === 'shopping').map(toListItem),
    readings: readings.map<Reading>((r) => ({ ...r })),
    movies: movies.map<Movie>((r) => ({ ...r })),
    stats: yearStats(db, year),
  };
}
