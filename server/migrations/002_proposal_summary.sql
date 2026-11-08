-- Phase 4（docs/07 §5）：提案需要保存 summary，apply 时作为 change 的 summary 传入 applyOps。
ALTER TABLE proposals ADD COLUMN summary TEXT NOT NULL DEFAULT '';
