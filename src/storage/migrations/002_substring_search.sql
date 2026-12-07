-- Substring search: a second full-text index split into three-letter pieces,
-- so a word inside a compound word is found too ("koe" finds "Kurssikoe").
-- Case is ignored but ä, ö and å stay distinct, as in the word index.
CREATE VIRTUAL TABLE items_trigram USING fts5(
  item_id UNINDEXED,
  title,
  body,
  tags,
  tokenize = "trigram"
);

INSERT INTO items_trigram(item_id, title, body, tags)
  SELECT item_id, title, body, tags FROM items_fts;
