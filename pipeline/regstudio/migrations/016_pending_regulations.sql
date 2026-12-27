-- A notified regulation and its market assessment may also be shown before legal review, marked
-- "awaiting legal review" (regstudio publish-pending), like orders, drafts and editions.
ALTER TABLE regulations ADD COLUMN pending_public INTEGER NOT NULL DEFAULT 0;
