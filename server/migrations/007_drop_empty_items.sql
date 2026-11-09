-- 007_drop_empty_items.sql · [Project-v3] create 不再预插空条目行（docs/PROJECT-REDESIGN §三期 1）。
-- 清掉历史 create 预插的空行：文本 trim 后为空 且 未勾选的行删除；
-- 已写入文本或有勾选的行不动（用户数据零损失）。
-- 幂等：DELETE 条件自洽，重放零影响。

DELETE FROM project_items WHERE trim(text) = '' AND done = 0;
