-- Each issue row is a single occurrence; there is no aggregation count.

ALTER TABLE issues DROP COLUMN occurrence_count;
