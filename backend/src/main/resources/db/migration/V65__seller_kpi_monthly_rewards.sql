-- ============================================================================
-- V65__seller_kpi_monthly_rewards.sql
-- Module: Commerce / Payment / Reward Ledger (Row 63 - UC22 & UC74)
-- Purpose:
--   1. Extend og70_validate_row to support CREDIT_SELLER_KPI and DEBIT_SELLER_KPI
--      on reward_ledger (fail-closed validation, preserving V1..V64 validators).
--   2. Persist monthly Seller KPI evaluations (with cutoff_at, Asia/Ho_Chi_Minh,
--      2-month window, policy_version, metrics & evidence snapshot).
--   3. Persist KTV/Admin approved grants with DB-enforced uniqueness on
--      (program_code, seller_id, cycle_month) independent of policy_version.
--   4. Persist immutable clawback history linked to original grant & offsetting
--      ledger entry, tracking unrecovered_amount without negative wallet balance.
-- ============================================================================

DO $migration$
DECLARE
    definition text;
BEGIN
    IF to_regprocedure('public.og65_validate_existing_row(text,jsonb,boolean)') IS NULL THEN
        definition := pg_get_functiondef('public.og70_validate_row(text,jsonb,boolean)'::regprocedure);
        EXECUTE replace(definition, 'FUNCTION public.og70_validate_row(', 'FUNCTION public.og65_validate_existing_row(');
    END IF;

    IF to_regprocedure('public.og65_validate_existing_row(text,jsonb,boolean)') IS NULL THEN
        RAISE EXCEPTION 'Migration V65 failed: backup validator og65_validate_existing_row not created' USING ERRCODE = '23514';
    END IF;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.og70_validate_row(s text, j jsonb, skip_not_valid boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    r og_compat.reward_ledger;
BEGIN
    IF s = 'reward_ledger' AND j->>'entry_type' = 'CREDIT_SELLER_KPI' THEN
        r := jsonb_populate_record(NULL::og_compat.reward_ledger, j);

        IF r.entry_id IS NULL OR r.user_id IS NULL OR r.created_at IS NULL
            OR r.actor_id IS NULL OR r.command_key IS NULL
            OR NULLIF(btrim(r.command_key), '') IS NULL THEN
            RAISE EXCEPTION 'Required field in reward_ledger CREDIT_SELLER_KPI' USING ERRCODE = '23502';
        END IF;

        IF r.points_delta IS NULL OR r.points_delta <= 0 OR r.points_delta > 10000
            OR r.order_id IS NOT NULL OR r.group_id IS NOT NULL
            OR r.reason IS NULL OR NULLIF(btrim(r.reason), '') IS NULL THEN
            RAISE EXCEPTION 'Invalid CREDIT_SELLER_KPI entry in reward_ledger' USING ERRCODE = '23514';
        END IF;

        RETURN;
    END IF;

    IF s = 'reward_ledger' AND j->>'entry_type' = 'DEBIT_SELLER_KPI' THEN
        r := jsonb_populate_record(NULL::og_compat.reward_ledger, j);

        IF r.entry_id IS NULL OR r.user_id IS NULL OR r.created_at IS NULL
            OR r.actor_id IS NULL OR r.command_key IS NULL
            OR NULLIF(btrim(r.command_key), '') IS NULL THEN
            RAISE EXCEPTION 'Required field in reward_ledger DEBIT_SELLER_KPI' USING ERRCODE = '23502';
        END IF;

        IF r.points_delta IS NULL OR r.points_delta >= 0
            OR r.order_id IS NOT NULL OR r.group_id IS NOT NULL
            OR r.reason IS NULL OR NULLIF(btrim(r.reason), '') IS NULL THEN
            RAISE EXCEPTION 'Invalid DEBIT_SELLER_KPI entry in reward_ledger' USING ERRCODE = '23514';
        END IF;

        RETURN;
    END IF;

    IF to_regprocedure('public.og65_validate_existing_row(text,jsonb,boolean)') IS NULL THEN
        RAISE EXCEPTION 'Backup validator public.og65_validate_existing_row missing' USING ERRCODE = '23514';
    END IF;

    PERFORM public.og65_validate_existing_row(s, j, skip_not_valid);
END;
$$;

CREATE TABLE IF NOT EXISTS public.seller_kpi_evaluations (
    evaluation_id               UUID PRIMARY KEY,
    program_code                VARCHAR(64) NOT NULL,
    seller_id                   BIGINT NOT NULL REFERENCES public.users(user_id),
    cycle_month                 CHAR(7) NOT NULL,
    policy_version              VARCHAR(64) NOT NULL,
    timezone                    VARCHAR(64) NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
    window_start_at             TIMESTAMPTZ NOT NULL,
    cutoff_at                   TIMESTAMPTZ NOT NULL,
    seller_approved_at          TIMESTAMPTZ,
    tenure_months_met           BOOLEAN NOT NULL,
    approved_listings_count     INT NOT NULL CHECK (approved_listings_count >= 0),
    completed_orders_2m         INT NOT NULL CHECK (completed_orders_2m >= 0),
    delivered_orders_2m         INT NOT NULL CHECK (delivered_orders_2m >= 0),
    returned_orders_2m          INT NOT NULL CHECK (returned_orders_2m >= 0),
    return_rate_percent         NUMERIC(7, 4),
    verified_reports_2m         INT NOT NULL CHECK (verified_reports_2m >= 0),
    eligible                    BOOLEAN NOT NULL,
    reward_coins                BIGINT NOT NULL CHECK (reward_coins >= 0 AND reward_coins <= 10000),
    failure_reasons             JSONB NOT NULL DEFAULT '[]'::jsonb,
    evidence_snapshot           JSONB NOT NULL DEFAULT '{}'::jsonb,
    status                      VARCHAR(32) NOT NULL DEFAULT 'PENDING_APPROVAL',
    evaluated_at                TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    approved_by                 BIGINT REFERENCES public.users(user_id),
    approved_at                 TIMESTAMPTZ,
    approval_note               TEXT,
    CONSTRAINT ck_seller_kpi_eval_cycle_format CHECK (cycle_month ~ '^[0-9]{4}-[0-9]{2}$'),
    CONSTRAINT ck_seller_kpi_eval_window CHECK (window_start_at < cutoff_at),
    CONSTRAINT ck_seller_kpi_eval_status CHECK (status IN ('PENDING_APPROVAL', 'INELIGIBLE', 'APPROVED_GRANTED', 'REJECTED'))
);

CREATE INDEX IF NOT EXISTS ix_seller_kpi_eval_seller_cycle
    ON public.seller_kpi_evaluations (program_code, seller_id, cycle_month, evaluated_at DESC);

CREATE TABLE IF NOT EXISTS public.seller_kpi_reward_grants (
    grant_id                    UUID PRIMARY KEY,
    evaluation_id               UUID NOT NULL REFERENCES public.seller_kpi_evaluations(evaluation_id),
    program_code                VARCHAR(64) NOT NULL,
    seller_id                   BIGINT NOT NULL REFERENCES public.users(user_id),
    cycle_month                 CHAR(7) NOT NULL,
    policy_version              VARCHAR(64) NOT NULL,
    granted_amount              BIGINT NOT NULL CHECK (granted_amount > 0 AND granted_amount <= 10000),
    clawed_back_amount          BIGINT NOT NULL DEFAULT 0 CHECK (clawed_back_amount >= 0 AND clawed_back_amount <= granted_amount),
    unrecovered_amount          BIGINT NOT NULL DEFAULT 0 CHECK (unrecovered_amount >= 0),
    wallet_label                VARCHAR(120) NOT NULL DEFAULT 'Thưởng hoạt động người bán',
    ledger_entry_id             UUID NOT NULL REFERENCES public.reward_ledger(entry_id),
    approved_by                 BIGINT NOT NULL REFERENCES public.users(user_id),
    approval_note               TEXT,
    status                      VARCHAR(32) NOT NULL DEFAULT 'GRANTED',
    granted_at                  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_seller_kpi_grant_program_seller_month UNIQUE (program_code, seller_id, cycle_month),
    CONSTRAINT ck_seller_kpi_grant_status CHECK (status IN ('GRANTED', 'PARTIALLY_CLAWED_BACK', 'CLAWED_BACK'))
);

CREATE INDEX IF NOT EXISTS ix_seller_kpi_grants_seller
    ON public.seller_kpi_reward_grants (seller_id, granted_at DESC);

CREATE TABLE IF NOT EXISTS public.seller_kpi_reward_clawbacks (
    clawback_id                 UUID PRIMARY KEY,
    grant_id                    UUID NOT NULL REFERENCES public.seller_kpi_reward_grants(grant_id),
    seller_id                   BIGINT NOT NULL REFERENCES public.users(user_id),
    original_ledger_entry_id    UUID NOT NULL REFERENCES public.reward_ledger(entry_id),
    offsetting_ledger_entry_id  UUID REFERENCES public.reward_ledger(entry_id),
    requested_amount            BIGINT NOT NULL CHECK (requested_amount > 0),
    recovered_amount            BIGINT NOT NULL CHECK (recovered_amount >= 0 AND recovered_amount <= requested_amount),
    unrecovered_amount          BIGINT NOT NULL CHECK (unrecovered_amount >= 0 AND recovered_amount + unrecovered_amount = requested_amount),
    reason                      TEXT NOT NULL CHECK (NULLIF(btrim(reason), '') IS NOT NULL),
    actor_id                    BIGINT NOT NULL REFERENCES public.users(user_id),
    command_key                 VARCHAR(150) NOT NULL,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_seller_kpi_clawback_command_key UNIQUE (command_key),
    CONSTRAINT ck_seller_kpi_clawback_ledger_consistency CHECK (
        (recovered_amount = 0 AND offsetting_ledger_entry_id IS NULL)
        OR (recovered_amount > 0 AND offsetting_ledger_entry_id IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS ix_seller_kpi_clawbacks_grant
    ON public.seller_kpi_reward_clawbacks (grant_id, created_at DESC);
