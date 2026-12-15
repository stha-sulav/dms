-- Standalone additive migration. Apply only after owner review.
-- This can be applied while the legacy users.role and users.status still exist.
CREATE TABLE public.public_patient_provisioning (
  user_pool_id text NOT NULL,
  cognito_sub uuid NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_pool_id, cognito_sub)
);
