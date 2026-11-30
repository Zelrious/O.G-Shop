-- ============================================================================
-- V67__seller_kpi_official_cutoff_reconciliation.sql
-- Module: Commerce / Payment / Seller KPI Monthly Rewards (Row 63)
-- Purpose:
--   1. Allow SUPERSEDED and NEEDS_RECONCILIATION statuses on
--      public.seller_kpi_evaluations so legacy early-locked mid-month records
--      can be safely superseded (preserving history) or flagged for
--      reconciliation (when a grant was already issued).
--   2. Link superseded early evaluations to the official end-of-month
--      evaluation via superseded_by_evaluation_id.
--   3. Track reconciliation_required / reconciliation_note on
--      public.seller_kpi_reward_grants without mutating reward_ledger entries.
-- ============================================================================

ALTER TABLE public.seller_kpi_evaluations
    DROP CONSTRAINT IF EXISTS ck_seller_kpi_eval_status;

ALTER TABLE public.seller_kpi_evaluations
    ADD CONSTRAINT ck_seller_kpi_eval_status CHECK (
        status IN (
            'PENDING_APPROVAL',
            'INELIGIBLE',
            'APPROVED_GRANTED',
            'REJECTED',
            'SUPERSEDED',
            'NEEDS_RECONCILIATION'
        )
    );

ALTER TABLE public.seller_kpi_evaluations
    ADD COLUMN IF NOT EXISTS superseded_by_evaluation_id UUID REFERENCES public.seller_kpi_evaluations(evaluation_id);

ALTER TABLE public.seller_kpi_reward_grants
    ADD COLUMN IF NOT EXISTS reconciliation_required BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.seller_kpi_reward_grants
    ADD COLUMN IF NOT EXISTS reconciliation_note TEXT;

