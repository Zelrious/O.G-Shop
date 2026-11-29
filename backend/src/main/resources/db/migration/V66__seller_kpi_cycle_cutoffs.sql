-- ============================================================================
-- V66__seller_kpi_cycle_cutoffs.sql
-- Module: Commerce / Payment / Seller KPI Monthly Rewards (Row 63)
-- Purpose:
--   Enforce a single immutable canonical cutoff_at per (program_code, seller_id,
--   cycle_month) in Asia/Ho_Chi_Minh so repeated or concurrent evaluations of the
--   same cycle cannot drift or overwrite the cycle cutoff timestamp.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.seller_kpi_cycle_cutoffs (
    program_code VARCHAR(64) NOT NULL,
    seller_id    BIGINT NOT NULL REFERENCES public.users(user_id),
    cycle_month  CHAR(7) NOT NULL,
    timezone     VARCHAR(64) NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
    cutoff_at    TIMESTAMPTZ NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pk_seller_kpi_cycle_cutoffs PRIMARY KEY (program_code, seller_id, cycle_month),
    CONSTRAINT ck_seller_kpi_cutoff_cycle_format CHECK (cycle_month ~ '^[0-9]{4}-[0-9]{2}$')
);
