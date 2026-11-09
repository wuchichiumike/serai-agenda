-- 005_movie_fields.sql · 电影卡加「上映年份」与「观后感」（对齐阅读卡 title/author/rate/note）。
-- released 自由文本（LEN_SHORT，同 author）；note 观后感（LEN_LONG，同 reading.note）。
-- SQLite 对 NOT NULL DEFAULT '' 列的 ALTER ADD COLUMN 是元数据级操作，老行自动补 ''。
ALTER TABLE movies ADD COLUMN released TEXT NOT NULL DEFAULT '';
ALTER TABLE movies ADD COLUMN note TEXT NOT NULL DEFAULT '';
