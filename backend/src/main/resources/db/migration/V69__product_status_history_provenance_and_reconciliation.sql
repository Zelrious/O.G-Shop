-- ============================================================================
-- V69__product_status_history_provenance_and_reconciliation.sql
-- Module: Catalog / Commerce / Seller KPI Monthly Rewards (Row 63)
-- Purpose:
--   1. Distinguish real trigger-captured product status transitions
--      (TRIGGER_INSERT / TRIGGER_UPDATE) from V68 synthetic backfill rows
--      (V68_BACKFILL) without modifying V68's checksum.
--   2. Classify existing pre-V69 rows in public.product_status_history:
--      - Rows with old_status IS NOT NULL or old_deleted_at IS NOT NULL are
--        genuine observed updates -> TRIGGER_UPDATE.
--      - Rows with old_status IS NULL and old_deleted_at IS NULL created before
--        V69 are marked V68_BACKFILL (unverified snapshot from current status)
--        so Seller KPI evaluation never trusts V68 backfill alone as proof of
--        historical status at cutoff without independent evidence.
--   3. Update og68_record_product_status_history() so all subsequent trigger
--      writes explicitly record source = 'TRIGGER_INSERT' or 'TRIGGER_UPDATE'.
-- ============================================================================

ALTER TABLE public.product_status_history
    ADD COLUMN IF NOT EXISTS source VARCHAR(32) NOT NULL DEFAULT 'V68_BACKFILL';

ALTER TABLE public.product_status_history
    DROP CONSTRAINT IF EXISTS ck_product_status_history_source;

ALTER TABLE public.product_status_history
    ADD CONSTRAINT ck_product_status_history_source CHECK (
        source IN ('TRIGGER_INSERT', 'TRIGGER_UPDATE', 'V68_BACKFILL')
    );

-- Existing observed transition rows (where old_status or old_deleted_at is present) are real trigger updates.
UPDATE public.product_status_history
SET source = 'TRIGGER_UPDATE'
WHERE source = 'V68_BACKFILL'
  AND (old_status IS NOT NULL OR old_deleted_at IS NOT NULL);

-- Existing initial rows (old_status IS NULL AND old_deleted_at IS NULL) remain 'V68_BACKFILL'
-- unless they are clearly post-V68 new DRAFT/PENDING inserts that have never been backfilled from a terminal status.
-- Leaving pre-V69 initial rows as 'V68_BACKFILL' ensures fail-closed detection of V68 backfilled snapshots
-- while all real transitions (TRIGGER_UPDATE) are preserved intact.

CREATE OR REPLACE FUNCTION public.og68_record_product_status_history()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    effective_time TIMESTAMPTZ;
BEGIN
    IF TG_OP = 'INSERT' THEN
        effective_time := COALESCE(NEW.updated_at, NEW.created_at, CURRENT_TIMESTAMP);
        INSERT INTO public.product_status_history(
            product_id, old_status, new_status, old_deleted_at, new_deleted_at, changed_at, source
        ) VALUES (
            NEW.product_id, NULL, NEW.status, NULL, NEW.deleted_at, effective_time, 'TRIGGER_INSERT'
        );
        RETURN NEW;
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
        IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at AND NEW.deleted_at IS NOT NULL THEN
            effective_time := NEW.deleted_at;
        ELSIF NEW.updated_at IS NOT NULL THEN
            effective_time := NEW.updated_at;
        ELSE
            effective_time := CURRENT_TIMESTAMP;
        END IF;

        INSERT INTO public.product_status_history(
            product_id, old_status, new_status, old_deleted_at, new_deleted_at, changed_at, source
        ) VALUES (
            NEW.product_id, OLD.status, NEW.status, OLD.deleted_at, NEW.deleted_at, effective_time, 'TRIGGER_UPDATE'
        );
    END IF;

    RETURN NEW;
END;
$$;

