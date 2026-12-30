ALTER TABLE author_meta ADD COLUMN category TEXT;
ALTER TABLE author_meta ADD COLUMN platforms_json TEXT;
ALTER TABLE author_meta ADD COLUMN hide_support_links INTEGER NOT NULL DEFAULT 0;
ALTER TABLE author_meta ADD COLUMN support_links_json TEXT;
