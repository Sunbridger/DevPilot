-- Remove the unused issue archive concept.
ALTER TABLE issues DROP COLUMN archived_at;
