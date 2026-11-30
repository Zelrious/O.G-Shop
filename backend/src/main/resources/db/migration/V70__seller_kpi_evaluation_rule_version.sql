-- ============================================================================
-- V70__seller_kpi_evaluation_rule_version.sql
-- Module: Commerce / Payment / Seller KPI Monthly Rewards (Row 63)
-- Purpose:
--   Track evaluation_rule_version on public.seller_kpi_evaluations so
--   PENDING_APPROVAL rows computed under pre-V69 rules (LEGACY_PRE_V69) at the
--   same official cutoff_at are immediately blocked from approval, re-evaluated
--   by the monthly job / API, and superseded by V2_LISTING_TIMELINE results
--   while preserving full evaluation history and existing reward_ledger grants.
-- ============================================================================

ALTER TABLE public.seller_kpi_evaluations
    ADD COLUMN IF NOT EXISTS evaluation_rule_version VARCHAR(32) NOT NULL DEFAULT 'LEGACY_PRE_V69';

ALTER TABLE public.seller_kpi_evaluations
    DROP CONSTRAINT IF EXISTS ck_seller_kpi_eval_rule_version;

ALTER TABLE public.seller_kpi_evaluations
    ADD CONSTRAINT ck_seller_kpi_eval_rule_version CHECK (
        evaluation_rule_version IN ('LEGACY_PRE_V69', 'V2_LISTING_TIMELINE')
    );

CREATE INDEX IF NOT EXISTS ix_seller_kpi_eval_seller_cycle_rule
    ON public.seller_kpi_evaluations (program_code, seller_id, cycle_month, cutoff_at, evaluation_rule_version);

